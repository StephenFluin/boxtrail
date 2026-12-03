'use strict';

import * as settings from '../../js/settings';
import * as throttle from '../../js/throttle';

describe('throttle', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  test('gaps are between 2 and 5 seconds', () => {
    expect(throttle.randomGapMillis(() => 0)).toBe(2000);
    expect(throttle.randomGapMillis(() => 0.999)).toBeCloseTo(4997, 0);
  });

  test('does not wait when the setting is off', async () => {
    jest.spyOn(settings, 'getBoolean').mockResolvedValue(false);
    const start = Date.now();
    await throttle.waitForTurn();
    await throttle.waitForTurn();
    expect(Date.now() - start).toBeLessThan(500);
  });

  test('spaces out concurrent loads when the setting is on', async () => {
    jest.useFakeTimers();
    jest.spyOn(settings, 'getBoolean').mockResolvedValue(true);
    jest.spyOn(Math, 'random').mockReturnValue(0);  // 2s gaps

    const started: number[] = [];
    const t0 = Date.now();
    const loads = [0, 1, 2].map(() =>
      throttle.waitForTurn().then(() => started.push(Date.now() - t0)));

    await jest.advanceTimersByTimeAsync(10_000);
    await Promise.all(loads);

    expect(started).toEqual([0, 2000, 4000]);
  });
});
