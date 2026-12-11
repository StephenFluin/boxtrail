'use strict';

import * as phases from '../../js/phases';
import * as request_log from '../../js/request_log';

function row(
  requestType: string,
  requested: number,
  fetched: number,
  cached: number = 0,
  working: number = 0,
): request_log.Row {
  return {
    requestType,
    label: request_log.label(requestType),
    counts: {
      requested, arrived: fetched + working, working,
      fetched, cached, shared: 0, failed: 0,
    },
  };
}

const states = (p: phases.Progress) => p.steps.map(s => s.state);

describe('phases.describe', () => {
  test('starts on finding orders', () => {
    const p = phases.describe([row('get_page_of_headers', 4, 0)], true, true);
    expect(states(p)).toEqual(['current', 'upcoming', 'upcoming']);
    expect(p.summary).toMatch(/^step 1 of 3, finding your orders/);
  });

  test('stays on finding orders until every list is read', () => {
    const p = phases.describe(
      [
        row('get_page_of_headers', 189, 83, 106),
        row('extractDetailPromise', 1293, 0, 994),
        row('fetch_payments', 1018, 335, 659),
      ],
      true,
      true,
    );
    expect(states(p)).toEqual(['current', 'upcoming', 'upcoming']);
    expect(p.steps[0].detail).toContain(
      '189 order list pages read · 1,293 orders found so far');
    expect(p.steps[1].detail).toContain('994 done already');
  });

  test('moves on to loading orders, with what is left', () => {
    const p = phases.describe(
      [
        row('get_page_of_headers', 206, 206),
        row('extractDetailPromise', 1000, 100, 0, 100),
        row('fetch_payments', 1000, 200),
        row('get_tracking_id', 400, 200),
      ],
      false,
      true,
    );
    expect(states(p)).toEqual(['done', 'current', 'upcoming']);
    expect(p.summary).toBe('step 2 of 3, loading orders (100 of 1,000 done)');
    // 900 detail, 800 payment and 200 tracking pages asked for, and two
    // tracking pages for each of the 800 orders whose detail page isn't in.
    expect(p.steps[1].detail).toContain('about 3,500 pages still to load');
    expect(p.fraction).toBeCloseTo(706 / 4206);
    expect(p.steps[2].name).toBe('Save the CSV');
  });

  test('ends on building the table', () => {
    const p = phases.describe(
      [
        row('get_page_of_headers', 2, 2),
        row('extractDetailPromise', 12, 12),
      ],
      false,
      false,
    );
    expect(states(p)).toEqual(['done', 'done', 'current']);
    expect(p.steps[2].name).toBe('Show your table');
    expect(p.fraction).toBe(1);
  });

  test('says so when the order list came from last time', () => {
    const p = phases.describe(
      [row('extractDetailPromise', 12, 3)], false, false);
    expect(p.steps[0].detail).toBe(
      'Order list kept from last time · 12 orders found.');
  });
});

describe('phases.describe with pages skipped', () => {
  const rows = [
    row('get_page_of_headers', 2, 2),
    row('extractDetailPromise', 12, 3),
  ];

  test('names only the pages the report loads', () => {
    const detail = (payments: boolean, tracking: boolean) =>
      phases.describe(rows, false, true, {payments, tracking}).steps[1].detail;
    expect(detail(true, false)).toContain(
      'its detail page and usually a payment page.');
    expect(detail(false, true)).toContain(
      'its detail page and usually a tracking page per package.');
    expect(detail(false, false)).toContain(
      'Payment and tracking pages are skipped');
  });
});
