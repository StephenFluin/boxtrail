'use strict';

import * as settings from '../../js/settings';
import * as throttle from '../../js/throttle';

describe('throttle', () => {
  afterEach(() => {
    throttle.endScrape();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  // Answers settings lookups as if this delay were chosen in the popup.
  function chooseDelay(choice: string | undefined, legacyCheckbox = false): void {
    vi.spyOn(settings, 'getString').mockResolvedValue(
      choice as unknown as string);
    vi.spyOn(settings, 'getBoolean').mockResolvedValue(legacyCheckbox);
  }

  test('each choice has its range of gaps', () => {
    expect(throttle.gapMillis('none', () => 0.5)).toBe(0);
    expect(throttle.gapMillis('1s', () => 0)).toBe(1000);
    expect(throttle.gapMillis('1s', () => 0.999)).toBe(1000);
    expect(throttle.gapMillis('2-5s', () => 0)).toBe(2000);
    expect(throttle.gapMillis('2-5s', () => 0.999)).toBeCloseTo(4997, 0);
    expect(throttle.gapMillis('8-12s', () => 0)).toBe(8000);
    expect(throttle.gapMillis('8-12s', () => 0.5)).toBe(10000);
  });

  test('the old checkbox carries over until a delay is chosen', async () => {
    chooseDelay(undefined, true);
    expect(await throttle.delayChoice()).toBe('2-5s');
    chooseDelay(undefined, false);
    expect(await throttle.delayChoice()).toBe('none');
    chooseDelay('1s', true);
    expect(await throttle.delayChoice()).toBe('1s');
    chooseDelay('nonsense', false);
    expect(await throttle.delayChoice()).toBe('none');
  });

  test('does not wait when the delay is instant', async () => {
    chooseDelay('none');
    const start = Date.now();
    await throttle.waitForTurn();
    await throttle.waitForTurn();
    expect(Date.now() - start).toBeLessThan(500);
  });

  let spacedClock = Date.now();

  test.each([
    ['1s', [0, 1000, 2000]],
    ['2-5s', [0, 2000, 4000]],
    ['8-12s', [0, 8000, 16000]],
  ])('spaces out concurrent loads with a %s delay', async (choice, expected) => {
    vi.useFakeTimers();
    // Pacing carries over between tests: start clear of the last one's.
    spacedClock += 3_600_000;
    vi.setSystemTime(spacedClock);
    chooseDelay(choice);
    vi.spyOn(Math, 'random').mockReturnValue(0);  // shortest gaps

    const started: number[] = [];
    const t0 = Date.now();
    const loads = [0, 1, 2].map(() =>
      throttle.waitForTurn().then(() => started.push(Date.now() - t0)));

    await vi.advanceTimersByTimeAsync(60_000);
    await Promise.all(loads);

    expect(started).toEqual(expected);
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
      chooseDelay('none');
    });

    test('is not paced when the delay is instant', async () => {
      throttle.beginScrape(true);

      const { started, done } = startLoads(3);
      await vi.advanceTimersByTimeAsync(0);
      await done;

      expect(started).toEqual([0, 0, 0]);
    });

    test('is paced by the chosen delay', async () => {
      chooseDelay('2-5s');
      vi.spyOn(Math, 'random').mockReturnValue(0);  // 2s gaps
      throttle.beginScrape(true);

      const { started, done } = startLoads(3);
      await vi.advanceTimersByTimeAsync(60_000);
      await done;

      expect(started).toEqual([0, 2000, 4000]);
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
      chooseDelay('2-5s');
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
