/*
 * Pacing of Amazon page loads. Cached results are never delayed.
 *
 * - The "page_load_delay" setting says how long to leave between the start
 *   of one load and the next: nothing, 1 second, 2-5 seconds or 8-12 seconds
 *   (the ranges are random). The slower choices are for people who would
 *   rather a report took longer than risk tripping Amazon's rate limits.
 * - A full history export ("full pull") is paced by the same setting. As it
 *   fetches thousands of pages in one go, it also reacts to trouble: a
 *   growing pause after each failed load, and a stop if Amazon keeps
 *   refusing.
 */

import * as settings from './settings';

export const SETTING_KEY = 'page_load_delay';

// The checkbox this setting replaced: on meant 2-5 seconds.
const LEGACY_SETTING_KEY = 'throttle_page_loads';

// Shortest and longest gap between page loads for each choice, in millis.
export const DELAYS = {
  'none': [0, 0],
  '1s': [1000, 1000],
  '2-5s': [2000, 5000],
  '8-12s': [8000, 12000],
} as const;

export type DelayChoice = keyof typeof DELAYS;

export function isDelayChoice(value: unknown): value is DelayChoice {
  return typeof value == 'string' && Object.hasOwn(DELAYS, value);
}

// After the nth failed load in a row, wait n times this (up to the cap)
// before the next one.
export const FULL_PULL_FAILURE_BACKOFF_MILLIS = 30_000;
export const FULL_PULL_MAX_BACKOFF_MILLIS = 5 * 60_000;
// This many failed loads in a row means Amazon is refusing us (signed out,
// rate limited, or down): stop rather than keep knocking.
export const FULL_PULL_MAX_CONSECUTIVE_FAILURES = 10;

// Earliest time the next page load may start.
let nextStartMillis = 0;

let fullPull = false;
let consecutiveFailures = 0;
let onTrouble: ((consecutiveFailures: number) => void) | null = null;

// Bumped when a scrape starts or stops, so loads still waiting for a turn
// from the previous scrape stop waiting instead of holding up the queue.
let generation = 0;
const wakers = new Set<() => void>();

// Hands out turns one at a time.
let queue: Promise<void> = Promise.resolve();

// The delay chosen in the popup's options.
export async function delayChoice(): Promise<DelayChoice> {
  try {
    const choice = await settings.getString(SETTING_KEY);

    if (isDelayChoice(choice)) {
      return choice;
    }

    // Not chosen yet: carry over the old checkbox.
    return await settings.getBoolean(LEGACY_SETTING_KEY) ? '2-5s' : 'none';
  } catch (ex) {
    // No chrome.storage (e.g. under test): don't throttle.
    return 'none';
  }
}

function between(min: number, max: number, random: () => number): number {
  return min + random() * (max - min);
}

export function gapMillis(
  choice: DelayChoice,
  random: () => number = Math.random,
): number {
  const [min, max] = DELAYS[choice];
  return between(min, max, random);
}

function wakeWaiters(): void {
  generation += 1;
  [...wakers].forEach(wake => wake());
}

// Call when a scrape starts. troubleHandler is called (once) if a full pull
// sees FULL_PULL_MAX_CONSECUTIVE_FAILURES failed loads in a row.
export function beginScrape(
  isFullPull: boolean,
  troubleHandler: ((consecutiveFailures: number) => void) | null = null,
): void {
  wakeWaiters();
  fullPull = isFullPull;
  onTrouble = troubleHandler;
  consecutiveFailures = 0;
}

// Call when a scrape is stopped: loads waiting for a turn are released
// straight away (their callers should check they're still wanted).
export function endScrape(): void {
  wakeWaiters();
  fullPull = false;
  onTrouble = null;
  consecutiveFailures = 0;
}

export function isFullPull(): boolean {
  return fullPull;
}

// Sleeps until nextStartMillis, even if that moves while we sleep. Returns
// false if the scrape we were waiting for ended meanwhile.
async function sleepUntilNextStart(myGeneration: number): Promise<boolean> {
  while (generation === myGeneration) {
    const wait = nextStartMillis - Date.now();
    if (wait <= 0) {
      return true;
    }
    await new Promise<void>(resolve => {
      const done = () => {
        clearTimeout(timer);
        wakers.delete(done);
        resolve();
      };
      const timer = setTimeout(done, wait);
      wakers.add(done);
    });
  }
  return false;
}

async function takeTurn(myGeneration: number): Promise<void> {
  if (generation !== myGeneration) {
    return;
  }

  const choice = await delayChoice();
  const paced = choice != 'none';

  // A full pull waits out its pause after a failed load (see noteResult)
  // even with the setting off.
  if (!paced && !fullPull) {
    return;
  }

  if (await sleepUntilNextStart(myGeneration) && paced) {
    nextStartMillis = Date.now() + gapMillis(choice);
  }
}

// Resolves when this page load may start. Concurrent callers are given
// successive turns, so loads stay spaced out however many tasks are running.
export function waitForTurn(): Promise<void> {
  const myGeneration = generation;
  const turn = queue.then(() => takeTurn(myGeneration));
  queue = turn.catch(() => {});
  return turn;
}

// Tell the throttle how a page load went. Only a full pull reacts: it slows
// down after a failure and gives up after too many in a row.
export function noteResult(ok: boolean): void {
  if (!fullPull) {
    return;
  }

  if (ok) {
    consecutiveFailures = 0;
    return;
  }

  consecutiveFailures += 1;
  const backoff = Math.min(
    consecutiveFailures * FULL_PULL_FAILURE_BACKOFF_MILLIS,
    FULL_PULL_MAX_BACKOFF_MILLIS,
  );
  nextStartMillis = Math.max(nextStartMillis, Date.now() + backoff);

  if (consecutiveFailures >= FULL_PULL_MAX_CONSECUTIVE_FAILURES && onTrouble) {
    const handler = onTrouble;
    onTrouble = null;
    handler(consecutiveFailures);
  }
}
