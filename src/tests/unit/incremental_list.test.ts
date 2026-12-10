'use strict';

import * as cachestuff from '../../js/cachestuff';
import * as orderHeader from '../../js/order_header';
import * as olp from '../../js/order_list_page';
import * as requestScheduler from '../../js/request_scheduler';
import * as stats from '../../js/statistics';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-03T12:00:00Z').getTime();

function header(n: number, daysAgo: number): orderHeader.IOrderHeader {
  return {
    id: `ord-${n}`,
    date: new Date(NOW - daysAgo * DAY),
    site: 'www.amazon.com',
    list_url: '', detail_url: '', payments_url: '', total: '$1.00', who: '',
  };
}

// An Amazon-like list: newest first, 10 per page, any startIndex allowed.
function fakeList(orders: orderHeader.IOrderHeader[]) {
  const calls: number[] = [];
  const fetchPage: olp.PageFetcher = async (start) => {
    calls.push(start);
    return { headers: orders.slice(start, start + 10) };
  };
  return { fetchPage, calls };
}

function memoryCache(): cachestuff.Cache & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async (k: string) => data.get(k),
    set: async (k: string, v: unknown) => { data.set(k, structuredClone(v)); },
    clear: async () => data.clear(),
    hitCount: () => 0,
  };
}

function scheduler(cache: cachestuff.Cache): requestScheduler.IRequestScheduler {
  const s = new stats.Statistics();
  return {
    schedule: () => {},
    abort: () => {},
    get_signin_warned: () => false,
    set_signin_warned: () => {},
    cache: () => cache,
    isLive: () => true,
    purpose: () => 'test',
    stats: () => s,
    overlay_url_map: () => ({}),
  };
}

const opts = { retryDelayMillis: 0 };

// 35 orders, one every 5 days, newest first.
const make = (count: number, offset = 0) =>
  Array.from({ length: count }, (_, i) => header(i + offset, (i + 1) * 5));

describe('fetchAllPages stop conditions', () => {
  test('stops at the first page holding a known order', async () => {
    const { fetchPage, calls } = fakeList(make(35));
    const r = await olp.fetchAllPages(fetchPage, {
      ...opts, batchSize: 1, knownIds: new Set(['ord-12']),
    });
    expect(r.overlapped).toBe(true);
    expect(calls).toEqual([0, 10]);
    expect(r.headers.length).toBe(20);
  });

  test('stops after the page that passes stopBefore', async () => {
    const { fetchPage, calls } = fakeList(make(35));
    const r = await olp.fetchAllPages(fetchPage, {
      ...opts, batchSize: 1, stopBefore: new Date(NOW - 60 * DAY),
    });
    expect(r.stoppedAtDate).toBe(true);
    expect(calls).toEqual([0, 10]);  // order 11 is 60 days old, 12 older
  });

  test('trusts an empty first page without retrying', async () => {
    const { fetchPage, calls } = fakeList([]);
    const r = await olp.fetchAllPages(fetchPage, {
      ...opts, firstBatchSize: 1, trustEmptyFirstPage: true,
    });
    expect(r.ended).toBe(true);
    expect(calls).toEqual([0]);
  });

  test('starts from startIndex', async () => {
    const { fetchPage, calls } = fakeList(make(35));
    const r = await olp.fetchAllPages(fetchPage, {
      ...opts, batchSize: 1, startIndex: 20,
    });
    expect(calls[0]).toBe(20);
    expect(r.headers.map(h => h.id)[0]).toBe('ord-20');
  });
});

describe('topUpBatchSize', () => {
  const summary = (count: number, savedDaysAgo: number) => ({
    headers: make(count), complete: true, savedAtMillis: NOW - savedDaysAgo * DAY,
  });

  test('a recent summary needs only the first page', () => {
    expect(olp.topUpBatchSize(summary(35, 1), NOW)).toBe(1);
  });

  test('scales with expected new orders, capped', () => {
    // 35 orders over 170 days = ~0.21/day; 100 days -> ~21 new -> 3 pages.
    expect(olp.topUpBatchSize(summary(35, 100), NOW)).toBe(3);
    expect(olp.topUpBatchSize(summary(35, 1000), NOW)).toBe(4);
  });
});

describe('getTemplateHeaders', () => {
  test('settled year: fetches once, then never again', async () => {
    const cache = memoryCache();
    const { fetchPage, calls } = fakeList(make(25));
    const first = await olp.getTemplateHeaders(
      fetchPage, 'k', true, null, scheduler(cache), opts, NOW);
    expect(first.headers.length).toBe(25);
    const fetched = calls.length;

    const second = await olp.getTemplateHeaders(
      fetchPage, 'k', true, null, scheduler(cache), opts, NOW);
    expect(second.headers.length).toBe(25);
    expect(calls.length).toBe(fetched);
  });

  test('current year: tops up with new orders only', async () => {
    const cache = memoryCache();
    const old = make(25, 100);
    const list1 = fakeList(old);
    await olp.getTemplateHeaders(
      list1.fetchPage, 'k', false, null, scheduler(cache), opts, NOW);

    // Three new orders arrive at the top; everything shifts down.
    const newer = [header(1, 0), header(2, 1), header(3, 2)];
    const list2 = fakeList([...newer, ...old]);
    const r = await olp.getTemplateHeaders(
      list2.fetchPage, 'k', false, null, scheduler(cache), opts, NOW + DAY);

    expect(list2.calls).toEqual([0]);  // first page holds a known order
    expect(r.headers.map(h => h.id)).toEqual(
      [...newer, ...old].map(h => h.id));
  });

  test('empty list: one page the first time, no retry after', async () => {
    const cache = memoryCache();
    const list = fakeList([]);
    await olp.getTemplateHeaders(
      list.fetchPage, 'k', false, null, scheduler(cache), opts, NOW);
    expect(list.calls).toEqual([0, 0]);  // checked twice: could be a glitch

    list.calls.length = 0;
    await olp.getTemplateHeaders(
      list.fetchPage, 'k', false, null, scheduler(cache), opts, NOW + DAY);
    expect(list.calls).toEqual([0]);  // was empty before, so trusted
  });

  test('date range stops early, and a later whole-year report carries on', async () => {
    const cache = memoryCache();
    const list = fakeList(make(35));
    const recent = await olp.getTemplateHeaders(
      list.fetchPage, 'k', false, new Date(NOW - 30 * DAY),
      scheduler(cache), opts, NOW);
    expect(recent.headers.length).toBe(10);
    expect(list.calls).toEqual([0]);

    list.calls.length = 0;
    const whole = await olp.getTemplateHeaders(
      list.fetchPage, 'k', false, null, scheduler(cache), opts, NOW);
    expect(whole.headers.length).toBe(35);
    // Top-up re-reads page 0, then resumes at 10 rather than re-walking.
    expect(list.calls[0]).toBe(0);
    expect(list.calls[1]).toBe(10);
  });
});
