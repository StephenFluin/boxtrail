/* Copyright(c) 2026 Philip Mulcahy. */

'use strict';

import * as cachestuff from '../../js/cachestuff';
import * as orderListPage from '../../js/order_list_page';
import * as priority from '../../js/priority';
import * as request from '../../js/request';
import * as requestLog from '../../js/request_log';
import * as requestScheduler from '../../js/request_scheduler';
import * as stats from '../../js/statistics';
import * as urls from '../../js/url';

function makeScheduler(cache: cachestuff.Cache): requestScheduler.IRequestScheduler {
  const s = new stats.Statistics();
  return {
    schedule: (task) => {
      void task.task();
    },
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

describe('cachestuff maxAgeMillis', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('returns fresh entry and rejects expired entry', async () => {
    let now = 1_000_000;
    vi.spyOn(Date.prototype, 'getTime').mockImplementation(() => now);

    const cache = cachestuff.createLocalCache('TEST_MAX_AGE');
    cache.clear();
    cache.set('k1', { hello: 'world' });

    await expect(cache.get('k1', 10_000)).resolves.toEqual({ hello: 'world' });
    expect(cache.hitCount()).toBe(1);

    now += 10_001;
    await expect(cache.get('k1', 10_000)).resolves.toBeUndefined();
    expect(cache.hitCount()).toBe(1);
    // Without maxAgeMillis, the entry is still readable.
    await expect(cache.get('k1')).resolves.toEqual({ hello: 'world' });
    expect(cache.hitCount()).toBe(2);
  });
});

describe('request.makeAsyncRequest CachePolicy and nocache', () => {
  test('nocache skips both reading and writing the cache', async () => {
    const getSpy = vi.fn().mockResolvedValue('STALE_CACHED');
    const setSpy = vi.fn().mockResolvedValue(undefined);
    const fakeCache: cachestuff.Cache = {
      get: getSpy,
      set: setSpy,
      clear: async () => {},
      hitCount: () => 0,
    };

    const fetcher: request.IFetcher = {
      execute: async () => ({
        target: { responseText: 'FRESH', responseURL: 'https://www.amazon.com/x' },
      }),
    };

    const result = await request.makeAsyncRequest(
      'https://www.amazon.com/x',
      'test_type',
      fetcher,
      (evt) => evt.target.responseText,
      makeScheduler(fakeCache),
      '1',
      true,
      'test',
    );

    expect(result).toBe('FRESH');
    expect(getSpy).not.toHaveBeenCalled();
    expect(setSpy).not.toHaveBeenCalled();
  });

  test('shouldCache prevents caching unwanted values and maxAgeMillis is forwarded', async () => {
    const getSpy = vi.fn().mockRejectedValue(new Error('miss'));
    const setSpy = vi.fn().mockResolvedValue(undefined);
    const fakeCache: cachestuff.Cache = {
      get: getSpy,
      set: setSpy,
      clear: async () => {},
      hitCount: () => 0,
    };

    const fetcher: request.IFetcher = {
      execute: async () => ({
        target: { responseText: '', responseURL: 'https://www.amazon.com/empty' },
      }),
    };

    const result = await request.makeAsyncRequest(
      'https://www.amazon.com/empty',
      'test_type',
      fetcher,
      (evt) => evt.target.responseText,
      makeScheduler(fakeCache),
      '1',
      false,
      'test',
      {
        maxAgeMillis: 5_000,
        shouldCache: (v) => v.length > 0,
      },
    );

    expect(result).toBe('');
    expect(getSpy).toHaveBeenCalledWith(expect.any(String), 5_000);
    expect(setSpy).not.toHaveBeenCalled();
  });
});

describe('request.makeAsyncRequest cache hits and scheduler slots', () => {
  // A scheduler with every slot busy: it queues tasks and never runs them.
  function makeBusyScheduler(cache: cachestuff.Cache) {
    const queued: unknown[] = [];
    const scheduler = {
      ...makeScheduler(cache),
      schedule: (task: unknown) => { queued.push(task); },
    } as requestScheduler.IRequestScheduler;
    return {scheduler, queued};
  }

  const fetcher: request.IFetcher = {
    execute: async () => ({
      target: { responseText: 'FRESH', responseURL: 'https://www.amazon.com/y' },
    }),
  };

  function makeCache(cached: unknown): cachestuff.Cache {
    return {
      get: vi.fn().mockResolvedValue(cached),
      set: vi.fn().mockResolvedValue(undefined),
      clear: async () => {},
      hitCount: () => 0,
    };
  }

  test('a cached result does not wait for a slot', async () => {
    const {scheduler, queued} = makeBusyScheduler(makeCache('CACHED'));

    const result = await request.makeAsyncRequest(
      'https://www.amazon.com/y', 'test_type', fetcher,
      (evt) => evt.target.responseText, scheduler, '1', false, 'test');

    expect(result).toBe('CACHED');
    expect(queued).toHaveLength(0);
    expect(scheduler.stats().get(stats.OStatsKey.CACHE_HIT_COUNT)).toBe(1);
  });

  test('a cache miss queues for a slot', async () => {
    const {scheduler, queued} = makeBusyScheduler(makeCache(undefined));

    void request.makeAsyncRequest(
      'https://www.amazon.com/y', 'test_type', fetcher,
      (evt) => evt.target.responseText, scheduler, '1', false, 'test');

    await new Promise(r => setTimeout(r, 20));
    expect(queued).toHaveLength(1);
  });
});

describe('request.makeAsyncRequest in-flight sharing', () => {
  function fakeCache(): cachestuff.Cache {
    return {
      get: vi.fn().mockResolvedValue(undefined),
      set: vi.fn().mockResolvedValue(undefined),
      clear: async () => {},
      hitCount: () => 0,
    };
  }

  test('identical concurrent requests fetch once', async () => {
    const execute = vi.fn(async () => ({
      target: { responseText: 'PAGE', responseURL: 'https://www.amazon.com/p' },
    }));
    const scheduler = makeScheduler(fakeCache());
    const make = () => request.makeAsyncRequest(
      'https://www.amazon.com/p', 'test_type', { execute },
      (evt) => evt.target.responseText, scheduler, '1', false, 'test',
    );

    const results = await Promise.all([make(), make()]);

    expect(results).toEqual(['PAGE', 'PAGE']);
    expect(execute).toHaveBeenCalledTimes(1);

    // Once settled, a later request fetches again (here the fake cache
    // misses).
    await make();
    expect(execute).toHaveBeenCalledTimes(2);
  });

  test('requests in different scrapes are not shared', async () => {
    const execute = vi.fn(async () => ({
      target: { responseText: 'PAGE', responseURL: 'https://www.amazon.com/q' },
    }));
    const make = (scheduler: requestScheduler.IRequestScheduler) =>
      request.makeAsyncRequest(
        'https://www.amazon.com/q', 'test_type', { execute },
        (evt) => evt.target.responseText, scheduler, '1', false, 'test',
      );

    await Promise.all([
      make(makeScheduler(fakeCache())),
      make(makeScheduler(fakeCache())),
    ]);

    expect(execute).toHaveBeenCalledTimes(2);
  });
});

describe('order_list_page.listPageCachePolicy', () => {
  test('bypasses cache for the current year, and last year in January', () => {
    const midJan = new Date('2027-01-15T12:00:00Z');
    expect(orderListPage.listPageCachePolicy(2027, 0, midJan).nocache).toBe(true);
    expect(orderListPage.listPageCachePolicy(2027, 10, midJan).nocache).toBe(true);
    expect(orderListPage.listPageCachePolicy(2026, 10, midJan).nocache).toBe(true);
  });

  test('caches every page of settled years forever, first page included', () => {
    const midJan = new Date('2027-01-15T12:00:00Z');
    expect(orderListPage.listPageCachePolicy(2025, 0, midJan))
      .toEqual({nocache: false});
    expect(orderListPage.listPageCachePolicy(2025, 10, midJan))
      .toEqual({nocache: false});
  });

  test('caches last year forever from February', () => {
    const midFeb = new Date('2027-02-15T12:00:00Z');
    expect(orderListPage.listPageCachePolicy(2027, 10, midFeb).nocache).toBe(true);
    expect(orderListPage.listPageCachePolicy(2026, 0, midFeb))
      .toEqual({nocache: false});
  });
});

describe('request.orderCachePolicy', () => {
  const now = new Date('2027-06-15T12:00:00Z');

  test('refreshes recent orders daily', () => {
    expect(request.orderCachePolicy(new Date('2027-06-01'), now).maxAgeMillis)
      .toBe(request.RECENT_ORDER_CACHE_MAX_AGE_MILLIS);
  });

  test('caches settled orders forever', () => {
    expect(request.orderCachePolicy(new Date('2027-03-01'), now).maxAgeMillis)
      .toBeUndefined();
  });

  test('treats unknown dates as recent', () => {
    expect(request.orderCachePolicy(null, now).maxAgeMillis)
      .toBe(request.RECENT_ORDER_CACHE_MAX_AGE_MILLIS);
    expect(request.orderCachePolicy(new Date('nonsense'), now).maxAgeMillis)
      .toBe(request.RECENT_ORDER_CACHE_MAX_AGE_MILLIS);
  });

  test('applies shouldCacheWhileRecent only to recent orders', () => {
    const recent = request.orderCachePolicy<string>(null, now, id => !!id);
    expect(recent.shouldCache?.('')).toBe(false);
    expect(recent.shouldCache?.('1Z999')).toBe(true);

    const settled = request.orderCachePolicy<string>(
      new Date('2027-03-01'), now, id => !!id);
    expect(settled.shouldCache).toBeUndefined();
  });
});

describe('cache policy acceptCached', () => {
  test('a refused cached result is loaded again', async () => {
    const execute = vi.fn(async () => ({
      target: { responseText: 'fresh', responseURL: 'https://www.amazon.com/a' },
    }));
    const scheduler = makeScheduler({
      get: vi.fn().mockResolvedValue('stale'),
      set: vi.fn().mockResolvedValue(undefined),
      clear: async () => {},
      hitCount: () => 0,
    });
    const make = (acceptCached: (v: string) => boolean) =>
      request.makeAsyncRequest(
        'https://www.amazon.com/a', 'extractDetailPromise', { execute },
        (evt) => evt.target.responseText, scheduler, '1', false, 'test',
        { acceptCached },
      );

    expect(await make(() => true)).toBe('stale');
    expect(execute).not.toHaveBeenCalled();
    expect(await make(v => v != 'stale')).toBe('fresh');
    expect(execute).toHaveBeenCalledTimes(1);
  });
});

describe('request_log', () => {
  test('counts requests by kind and outcome', async () => {
    requestLog.reset();
    const execute = vi.fn(async () => ({
      target: { responseText: 'D', responseURL: 'https://www.amazon.com/d' },
    }));
    const scheduler = makeScheduler({
      get: vi.fn().mockResolvedValue(undefined),
      set: vi.fn().mockResolvedValue(undefined),
      clear: async () => {},
      hitCount: () => 0,
    });
    const make = () => request.makeAsyncRequest(
      'https://www.amazon.com/d', 'extractDetailPromise', { execute },
      (evt) => evt.target.responseText, scheduler, '1', false, 'test',
    );

    await Promise.all([make(), make()]);

    expect(requestLog.rows()).toEqual([{
      requestType: 'extractDetailPromise',
      label: 'Order detail pages',
      counts: {
        requested: 2, arrived: 1, working: 0,
        fetched: 1, cached: 0, shared: 1, failed: 0,
      },
    }]);
  });

  test('a page that is in but waiting on others counts as loaded', async () => {
    requestLog.reset();
    let release: () => void = () => {};
    const followOns = new Promise<void>(resolve => { release = resolve; });
    const scheduler = makeScheduler({
      get: vi.fn().mockResolvedValue(undefined),
      set: vi.fn().mockResolvedValue(undefined),
      clear: async () => {},
      hitCount: () => 0,
    });
    const result = request.makeAsyncRequest(
      'https://www.amazon.com/d2', 'extractDetailPromise',
      { execute: async () => ({
        target: { responseText: 'D', responseURL: 'https://www.amazon.com/d2' },
      }) },
      async (evt) => { await followOns; return evt.target.responseText; },
      scheduler, '1', false, 'test',
    );

    await vi.waitFor(() =>
      expect(requestLog.rows()[0].counts.working).toBe(1));
    const waiting = requestLog.rows()[0].counts;
    expect(requestLog.done(waiting)).toBe(0);
    expect(requestLog.loaded(waiting)).toBe(1);
    expect(requestLog.waiting(waiting)).toBe(0);

    release();
    await result;
    const after = requestLog.rows()[0].counts;
    expect(after.working).toBe(0);
    expect(requestLog.done(after)).toBe(1);
  });

  test('knows when every order list has been read', () => {
    requestLog.reset();
    expect(requestLog.readingLists()).toBe(false);
    requestLog.listStarted();
    requestLog.listStarted();
    requestLog.listFinished();
    expect(requestLog.readingLists()).toBe(true);
    requestLog.listFinished();
    expect(requestLog.readingLists()).toBe(false);
  });
});

describe('priority', () => {
  test('order list pages go ahead of every order page', () => {
    const queued = [
      priority.forOrder('111-0000001-0000001'),
      priority.forOrder('D01-1234567-1234567'),
      priority.forOrder(null),
      priority.ORDER_SHARED,
      priority.LIST_PAGE,
    ].sort();
    expect(queued[0]).toBe(priority.LIST_PAGE);
    expect(queued[1]).toBe(priority.ORDER_SHARED);
  });
});



describe('url.cacheKeyUrl', () => {
  test('drops positional /ref= segments and tracking parameters', () => {
    const a = urls.cacheKeyUrl(
      'https://www.amazon.com/gp/your-account/order-details/' +
      'ref=ppx_yo_dt_b_order_details_o00?ie=UTF8&orderID=111-2&ref_=x');
    const b = urls.cacheKeyUrl(
      'https://www.amazon.com/gp/your-account/order-details/' +
      'ref=ppx_yo_dt_b_order_details_o07?orderID=111-2&ie=UTF8');
    expect(a).toBe(b);
    expect(a).toBe(
      'https://www.amazon.com/gp/your-account/order-details?ie=UTF8&orderID=111-2');
  });

  test('keeps parameters that change the page', () => {
    expect(urls.cacheKeyUrl('https://www.amazon.com/x?orderID=1'))
      .not.toBe(urls.cacheKeyUrl('https://www.amazon.com/x?orderID=2'));
  });

  test('leaves unparseable URLs alone', () => {
    expect(urls.cacheKeyUrl('not a url')).toBe('not a url');
  });
});
