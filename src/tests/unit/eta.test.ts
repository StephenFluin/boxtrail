'use strict';

import * as eta from '../../js/eta';
import * as request_log from '../../js/request_log';

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;

function row(
  requestType: string,
  requested: number,
  fetched: number,
  cached: number = 0,
): request_log.Row {
  return {
    requestType,
    label: request_log.label(requestType),
    counts: {
      requested, arrived: fetched, working: 0,
      fetched, cached, shared: 0, failed: 0,
    },
  };
}

describe('eta.formatDuration', () => {
  test.each([
    [0, '0 sec'],
    [45 * SEC, '45 sec'],
    [59.8 * SEC, '1 min'],
    [12 * MIN + 20 * SEC, '12 min'],
    [59.7 * MIN, '1 hr'],
    [HOUR + 40 * MIN, '1 hr 40 min'],
    [3 * HOUR, '3 hr'],
    [27 * HOUR, '1 day 3 hr'],
    [48 * HOUR, '2 days'],
    [-5, '0 sec'],
  ])('%d ms -> %s', (ms, expected) => {
    expect(eta.formatDuration(ms)).toBe(expected);
  });
});

describe('eta.formatFinishTime', () => {
  const now = new Date(2026, 11, 10, 14, 0).getTime();
  const time = (d: Date) =>
    d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});

  test('later today is just the time', () => {
    const finish = new Date(2026, 11, 10, 15, 45);
    expect(eta.formatFinishTime(finish.getTime(), now)).toBe(time(finish));
  });

  test('tomorrow says so', () => {
    const finish = new Date(2026, 11, 11, 1, 5);
    expect(eta.formatFinishTime(finish.getTime(), now))
      .toBe(`tomorrow at ${time(finish)}`);
  });

  test('later in the week names the day', () => {
    const finish = new Date(2026, 11, 13, 9, 0);
    expect(eta.formatFinishTime(finish.getTime(), now))
      .toMatch(/^\S+ at /);
  });
});

describe('eta.Estimator', () => {
  test('has no rate until there is enough to go on', () => {
    const e = new eta.Estimator();
    e.sample(0, 0);
    expect(e.rate()).toBeNull();
    e.sample(10 * SEC, 5);
    expect(e.rate()).toBeNull();  // too short a time
    e.sample(30 * SEC, 6);
    expect(e.rate()).not.toBeNull();
  });

  test('estimates from a steady pace', () => {
    const e = new eta.Estimator();
    for (let i = 0; i <= 6; i++) {
      e.sample(i * 10 * SEC, i);  // a page every 10 seconds
    }
    expect(e.remainingMillis(360)).toBeCloseTo(HOUR, -2);
  });

  test('follows the recent pace, not the whole run', () => {
    const e = new eta.Estimator();
    // 1000 cached pages in the first minute, then one page every 10s.
    e.sample(0, 0);
    e.sample(MIN, 1000);
    for (let i = 1; i <= 60; i++) {
      e.sample(MIN + i * 10 * SEC, 1000 + i);
    }
    expect(e.remainingMillis(6)).toBeCloseTo(MIN, -3);
  });

  test('starts again when the counts do', () => {
    const e = new eta.Estimator();
    e.sample(0, 0);
    e.sample(MIN, 100);
    e.sample(2 * MIN, 2);
    expect(e.rate()).toBeNull();
  });
});

describe('eta.workload', () => {
  test('is still counting while the order lists are being read', () => {
    const w = eta.workload([row('get_page_of_headers', 8, 3)], true);
    expect(w).toEqual({done: 3, remaining: 5, counting: true});
  });

  test('a gap between batches of list pages is still counting', () => {
    const w = eta.workload([row('get_page_of_headers', 8, 8)], true);
    expect(w.counting).toBe(true);
  });

  test('allows for pages that waiting orders will need', () => {
    const w = eta.workload([
      row('get_page_of_headers', 4, 4),
      row('extractDetailPromise', 100, 10),
      row('fetch_payments', 10, 8),
      row('get_tracking_id', 20, 15),
    ], false);
    // 90 orders waiting, each needing 2 tracking pages like the first 10
    // did, plus the 7 pages already asked for. Payment pages are asked for
    // with the order, so they're counted already.
    expect(w.counting).toBe(false);
    expect(w.done).toBe(4 + 10 + 8 + 15);
    expect(w.remaining).toBe(90 + 7 + 90 * 2);
  });

  test('orders whose detail page is in have asked for their pages', () => {
    const details = row('extractDetailPromise', 100, 0);
    // 40 detail pages are in and waiting on their tracking pages.
    details.counts.arrived = 40;
    details.counts.working = 40;
    const w = eta.workload([details, row('get_tracking_id', 80, 0)], false);
    expect(w.done).toBe(0);
    expect(w.remaining).toBe(100 + 80 + 60 * 2);
  });
});

describe('eta.estimate and describe', () => {
  test('nothing to go on: elapsed time only', () => {
    const est = eta.estimate([], false, new eta.Estimator(), 5 * MIN);
    expect(eta.describe(0, 5 * MIN, est)).toBe('Elapsed 5 min');
  });

  test('no estimate while the order list is being read', () => {
    const est = eta.estimate(
      [row('get_page_of_headers', 8, 3)], true, new eta.Estimator(), MIN);
    expect(est.kind).toBe('counting');
    expect(eta.describe(0, MIN, est)).toMatch(/^Elapsed 1 min · /);
  });

  test('gives time left and a finish time once the pace is known', () => {
    const estimator = new eta.Estimator();
    let est: eta.Estimate = {kind: 'none'};

    for (let i = 0; i <= 6; i++) {
      est = eta.estimate(
        [
          row('get_page_of_headers', 1, 1),
          row('extractDetailPromise', 366, i),
        ],
        false,
        estimator,
        i * 10 * SEC,
      );
    }

    expect(est.kind).toBe('known');
    expect(eta.describe(0, MIN, est)).toMatch(
      /^Elapsed 1 min · about 1 hr left · should finish around /);
  });

  test('says nearly done at the very end', () => {
    expect(eta.describe(0, MIN, {kind: 'known', finishAtMillis: MIN + 5 * SEC}))
      .toBe('Elapsed 1 min · nearly done');
  });
});
