/*
 * Optional throttling of Amazon page loads, for people who would rather a
 * report took longer than risk tripping Amazon's rate limits. When the
 * "throttle_page_loads" setting is on, each page load starts 2-5 seconds
 * (randomly) after the previous one. Cached results aren't delayed.
 */

import * as settings from './settings';

export const SETTING_KEY = 'throttle_page_loads';
export const MIN_GAP_MILLIS = 2000;
export const MAX_GAP_MILLIS = 5000;

// Earliest time the next page load may start.
let nextStartMillis = 0;

async function enabled(): Promise<boolean> {
  try {
    return !!(await settings.getBoolean(SETTING_KEY));
  } catch (ex) {
    // No chrome.storage (e.g. under test): don't throttle.
    return false;
  }
}

export function randomGapMillis(random: () => number = Math.random): number {
  return MIN_GAP_MILLIS + random() * (MAX_GAP_MILLIS - MIN_GAP_MILLIS);
}

// Resolves when this page load may start. Concurrent callers are given
// successive slots, so loads stay spaced out however many tasks are running.
export async function waitForTurn(): Promise<void> {
  if (!(await enabled())) {
    return;
  }

  const now = Date.now();
  const start = Math.max(now, nextStartMillis);
  nextStartMillis = start + randomGapMillis();

  if (start > now) {
    await new Promise(resolve => setTimeout(resolve, start - now));
  }
}
