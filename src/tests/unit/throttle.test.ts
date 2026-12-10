'use strict';

import * as settings from '../../js/settings';
import * as throttle from '../../js/throttle';

describe('throttle', () => {
  afterEach(() => {
    throttle.endScrape();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  test('gaps are between 2 and 5 seconds', () => {
    expect(throttle.randomGapMillis(() => 0)).toBe(2000);
    expect(throttle.randomGapMillis(() => 0.999)).toBeCloseTo(4997, 0);
  });

  test('does not wait when the setting is off', async () => {
    vi.spyOn(settings, 'getBoolean').mockResolvedValue(false);
    const start = Date.now();
    await throttle.waitForTurn();
    await throttle.waitForTurn();
    expect(Date.now() - start).toBeLessThan(500);
  });

  test('spaces out concurrent loads when the setting is on', async () => {
    vi.useFakeTimers();
    vi.spyOn(settings, 'getBoolean').mockResolvedValue(true);
    vi.spyOn(Math, 'random').mockReturnValue(0);  // 2s gaps

    const started: number[] = [];
    const t0 = Date.now();
    const loads = [0, 1, 2].map(() =>
      throttle.waitForTurn().then(() => started.push(Date.now() - t0)));

    await vi.advanceTimersByTimeAsync(10_000);
    await Promise.all(loads);

    expect(started).toEqual([0, 2000, 4000]);
  });

  describe('full pull', () => {
    // Starts loads as fast as the throttle allows; returns their start times.
    function startLoads(count: number): { started: number[], done: Promise<unknown> } {
      const started: number[] = [];
      const t0 = Date.now();
      const done = Promise.all(Array.from({ length: count }, () =>
        throttle.waitForTurn().then(() => started.push(Date.now() - t0))));
      return { started, done };
    }

    let testClock = Date.now();

    beforeEach(() => {
      vi.useFakeTimers();
      // Pacing carries over from one scrape to the next, so start each
      // test far enough on that the previous test's has expired.
      testClock += 24 * 3_600_000;
      vi.setSystemTime(testClock);
      vi.spyOn(settings, 'getBoolean').mockResolvedValue(false);
    });

    test('gaps are between 8 and 12 seconds', () => {
      expect(throttle.fullPullGapMillis(() => 0)).toBe(8000);
      expect(throttle.fullPullGapMillis(() => 0.5)).toBe(10000);
      expect(throttle.fullPullGapMillis(() => 0.999)).toBeCloseTo(11996, 0);
    });

    test('paces loads even though the setting is off', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0.5);  // 10s gaps
      throttle.beginScrape(true);

      const { started, done } = startLoads(3);
      await vi.advanceTimersByTimeAsync(60_000);
      await done;

      expect(started).toEqual([0, 10_000, 20_000]);
    });

    test('rests for a minute or more after a run of loads', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0);  // 8s gaps, rest after 40
      throttle.beginScrape(true);

      const { started, done } = startLoads(42);
      await vi.advanceTimersByTimeAsync(3_600_000);
      await done;

      const gaps = started.slice(1).map((t, i) => t - started[i]);
      expect(gaps.slice(0, 39).every(g => g === 8000)).toBe(true);
      expect(gaps[39]).toBe(throttle.FULL_PULL_MIN_REST_MILLIS);
      expect(gaps[40]).toBe(8000);
    });

    test('waits longer after each failed load', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0);
      throttle.beginScrape(true);

      await throttle.waitForTurn();
      throttle.noteResult(false);
      throttle.noteResult(false);

      const { started, done } = startLoads(1);
      await vi.advanceTimersByTimeAsync(600_000);
      await done;

      expect(started).toEqual([2 * throttle.FULL_PULL_FAILURE_BACKOFF_MILLIS]);
    });

    test('a success forgets earlier failures', () => {
      const trouble = vi.fn();
      throttle.beginScrape(true, trouble);

      for (let i = 0; i < 30; i++) {
        throttle.noteResult(false);
        throttle.noteResult(true);
      }

      expect(trouble).not.toHaveBeenCalled();
    });

    test('reports trouble once after too many failures in a row', () => {
      const trouble = vi.fn();
      throttle.beginScrape(true, trouble);

      for (let i = 0; i < throttle.FULL_PULL_MAX_CONSECUTIVE_FAILURES + 3; i++) {
        throttle.noteResult(false);
      }

      expect(trouble).toHaveBeenCalledTimes(1);
      expect(trouble).toHaveBeenCalledWith(
        throttle.FULL_PULL_MAX_CONSECUTIVE_FAILURES);
    });

    test('ending the scrape releases loads waiting for a turn', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0.5);
      throttle.beginScrape(true);

      const { started, done } = startLoads(4);
      await vi.advanceTimersByTimeAsync(1000);
      expect(started).toEqual([0]);

      throttle.endScrape();
      await vi.advanceTimersByTimeAsync(0);
      await done;

      expect(started).toEqual([0, 1000, 1000, 1000]);
      expect(throttle.isFullPull()).toBe(false);
    });

    test('an ordinary report ignores failures', async () => {
      const trouble = vi.fn();
      throttle.beginScrape(false, trouble);

      for (let i = 0; i < 20; i++) {
        throttle.noteResult(false);
      }

      const { started, done } = startLoads(2);
      await vi.advanceTimersByTimeAsync(0);
      await done;

      expect(trouble).not.toHaveBeenCalled();
      expect(started).toEqual([0, 0]);
    });
  });
});
