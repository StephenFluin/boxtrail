/*
 * Pacing of Amazon page loads. Cached results are never delayed.
 *
 * - Normally loads aren't paced at all.
 * - With the "throttle_page_loads" setting on, each load starts 2-5 seconds
 *   (randomly) after the previous one, for people who would rather a report
 *   took longer than risk tripping Amazon's rate limits.
 * - A full history export ("full pull") fetches thousands of pages in one
 *   go, so it is paced far more gently whatever the setting says: one load
 *   every 8-12 seconds, a rest of a minute or two every 40-60 loads, a
 *   growing pause after each failed load, and a stop if Amazon keeps
 *   refusing.
 */

import * as settings from './settings';

export const SETTING_KEY = 'throttle_page_loads';
export const MIN_GAP_MILLIS = 2000;
export const MAX_GAP_MILLIS = 5000;

export const FULL_PULL_MIN_GAP_MILLIS = 8000;
export const FULL_PULL_MAX_GAP_MILLIS = 12000;
export const FULL_PULL_MIN_LOADS_BEFORE_REST = 40;
export const FULL_PULL_MAX_LOADS_BEFORE_REST = 60;
export const FULL_PULL_MIN_REST_MILLIS = 60_000;
export const FULL_PULL_MAX_REST_MILLIS = 120_000;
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
let loadsBeforeRest = 0;
let consecutiveFailures = 0;
let onTrouble: ((consecutiveFailures: number) => void) | null = null;

// Bumped when a scrape starts or stops, so loads still waiting for a turn
// from the previous scrape stop waiting instead of holding up the queue.
let generation = 0;
const wakers = new Set<() => void>();

// Hands out turns one at a time.
let queue: Promise<void> = Promise.resolve();

async function settingEnabled(): Promise<boolean> {
  try {
    return !!(await settings.getBoolean(SETTING_KEY));
  } catch (ex) {
    // No chrome.storage (e.g. under test): don't throttle.
    return false;
  }
}

function between(min: number, max: number, random: () => number): number {
  return min + random() * (max - min);
}

export function randomGapMillis(random: () => number = Math.random): number {
  return between(MIN_GAP_MILLIS, MAX_GAP_MILLIS, random);
}

export function fullPullGapMillis(random: () => number = Math.random): number {
  return between(FULL_PULL_MIN_GAP_MILLIS, FULL_PULL_MAX_GAP_MILLIS, random);
}

function nextRestCountdown(): number {
  return Math.round(between(
    FULL_PULL_MIN_LOADS_BEFORE_REST,
    FULL_PULL_MAX_LOADS_BEFORE_REST,
    Math.random,
  ));
}

function nextFullPullGapMillis(): number {
  loadsBeforeRest -= 1;
  if (loadsBeforeRest > 0) {
    return fullPullGapMillis();
  }
  loadsBeforeRest = nextRestCountdown();
  return between(
    FULL_PULL_MIN_REST_MILLIS, FULL_PULL_MAX_REST_MILLIS, Math.random);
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
  loadsBeforeRest = nextRestCountdown();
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

  const paced = fullPull || await settingEnabled();
  if (!paced) {
    return;
  }

  if (await sleepUntilNextStart(myGeneration)) {
    nextStartMillis = Date.now() +
      (fullPull ? nextFullPullGapMillis() : randomGapMillis());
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
