/* Copyright(c) 2023 Philip Mulcahy. */

import * as base from './request_base';
import * as iframeWorker from './iframe-worker';
import * as request_log from './request_log';
import * as request_scheduler from './request_scheduler';
import * as stats from './statistics';
import * as throttle from './throttle';
import * as signin from './signin';
import * as urls from './url';

'use strict';

interface IResponse<T> {
  result: T,
  query: string
}

export interface IFetcher {
  execute(): Promise<BoxtrailResponseEvent>;
}

export interface CachePolicy<T> {
  maxAgeMillis?: number;
  shouldCache?: (value: T) => boolean;
  // false: a cached result isn't good enough this time (e.g. it was saved
  // without something this report needs), so load the page again.
  acceptCached?: (value: T) => boolean;
}

const DAY_MILLIS = 24 * 60 * 60 * 1000;

// Orders younger than this can still change: delivery status, tracking
// numbers, refunds and returns. Older orders are treated as settled.
export const RECENT_ORDER_MILLIS = 60 * DAY_MILLIS;
export const RECENT_ORDER_CACHE_MAX_AGE_MILLIS = DAY_MILLIS;

// Cache policy for pages about one order (details, payments, items,
// tracking): refreshed daily while the order is recent, then cached
// forever. An unknown date counts as recent.
// shouldCacheWhileRecent can refuse to cache a result that may just be
// early (e.g. no tracking number yet). It isn't applied to settled orders,
// whose results won't improve, so they're never fetched again.
export function orderCachePolicy<T>(
  orderDate: Date | null,
  now: Date = new Date(),
  shouldCacheWhileRecent?: (value: T) => boolean,
): CachePolicy<T> {
  const known = orderDate !== null && !isNaN(orderDate.getTime());
  const recent = !known ||
    now.getTime() - orderDate.getTime() < RECENT_ORDER_MILLIS;
  return recent
    ? {
      maxAgeMillis: RECENT_ORDER_CACHE_MAX_AGE_MILLIS,
      shouldCache: shouldCacheWhileRecent,
    }
    : {};
}

function makeXHRTask(
  url: string,
  scheduler: request_scheduler.IRequestScheduler,
): IFetcher {
  return {
    execute: () => {
      const eventPromise = new Promise<BoxtrailResponseEvent>( (resolve, reject) => {
        const xhr = new XMLHttpRequest();
        console.log('opening xhr on ' + url);
        xhr.open('GET', url, true);

        xhr.onerror = (): void => {
          if (!signin.checkTooManyRedirects(url, xhr) ) {
            console.log('Unknown error fetching ', url);
          }

          const msg = 'got error from XMLHttpRequest';
          reject(msg);
        };

        xhr.onload = (): void => {
          console.debug('got response for', url);

          if (!scheduler.isLive()) {
            reject('scheduler no longer live');
            return;
          }

          try {
            if (
              xhr.responseURL.includes('/signin?') || xhr.status == 404
            ) {
              const msg = `Got sign-in redirect or 404: ${url} ${xhr.status}`;
              console.warn(msg);

              if (!scheduler.get_signin_warned()) {
                signin.alertPartiallyLoggedOutAndOpenLoginTab(url);
                scheduler.set_signin_warned();
              }

              reject(msg);
              return;
            } else if ( xhr.status != 200 ) {
              const msg = 'Got HTTP' + xhr.status + ' fetching ' + url;
              console.warn(msg);
              reject(msg);
              return;
            } else {
              const msg = 'Finished ' + url;
              console.debug(msg);
              resolve({
                target: {
                  responseText: xhr.responseText,
                  responseURL: xhr.responseURL,
                }
              });
              return;
            }
          } catch (ex) {
            const msg = 'req handling caught unexpected: ' + ex;
            console.error(msg);
            reject(msg);
            return;
          }
          reject('I don\'t know how I got here, but I shouldn\'t have');
        };

        xhr.timeout = 20000;  // 20 seconds

        xhr.ontimeout = (): void => {
          if (scheduler.isLive()) {
            const msg = 'Timed out while fetching: ' + url;
            console.warn(msg);
            reject(msg);
          }
        };

        xhr.send();
      });

      return eventPromise;
    },
  };
}

function makeDynamicFetchTask(
  url: string,
  readyXPath: string,
  purpose: string,
  emptyXPath: string = '',
): IFetcher {
  return {
    execute: async function(): Promise<BoxtrailResponseEvent>{
      const response = await iframeWorker.fetchURL(
        url, readyXPath, purpose, undefined, emptyXPath);

      return {
        target: {
          responseText: response.html,
          responseURL: url,
        }
      };
    },
  };
}

export type BoxtrailResponseEvent = {
  target: {
    responseText: string;
    responseURL: string;
  }
};

export type EventConverter<T> = (evt: BoxtrailResponseEvent) => T | Promise<T>;

// Embedding this code in BoxtrailRequest.constructor means initialisation order
// nightmares - at least we keep the mess isolated by doing it in a dedicated
// function here.
function make_promise_with_callbacks<T>(): {
  resolve: (t: T)=>void,
  reject: (s: string)=>void,
  promise: Promise<T>,
} {
  let resolve: (t: T)=>void = () => {};
  let reject: (s: string)=>void = () => {};
  const promise: Promise<T> = new Promise<T>( (res, rej) => {
    resolve = res;
    reject= rej;
  });

  return {
    resolve: resolve,
    reject: reject,
    promise: promise,
  };
}

class BoxtrailRequest<T> {
  _state: base.State = base.State.NEW;
  _url: string;
  _request_type: string;
  _fetcher: IFetcher;
  _event_converter: EventConverter<T>;
  _scheduler: request_scheduler.IRequestScheduler;
  _priority: string;
  _nocache: boolean;
  _cache_policy: CachePolicy<T>;
  _debug_context: string;
  _resolve_response: (response: IResponse<T>) => void;
  _reject_response: (error :string) => void;
  _response: Promise<IResponse<T>>;
  _from_cache = false;
  _arrived = false;  // Amazon sent the page (it may yet fail to convert)

  constructor(
    url: string,
    request_type: string,  // contributes to cache key
    fetcher: IFetcher,
    event_converter: EventConverter<T>,
    scheduler: request_scheduler.IRequestScheduler,
    priority: string,
    nocache: boolean,
    debug_context: string,
    cache_policy: CachePolicy<T> = {},
  ) {
    this._url = urls.normalizeUrl(url, urls.getSite());
    this._request_type = request_type;
    this._fetcher = fetcher;
    this._event_converter = event_converter;
    this._scheduler = scheduler;
    this._priority = priority;
    this._nocache = nocache;
    this._cache_policy = cache_policy;
    this._debug_context = debug_context;
    const response_promise_stuff = make_promise_with_callbacks<IResponse<T>>();
    this._response = response_promise_stuff.promise;
    this._resolve_response = response_promise_stuff.resolve;
    this._reject_response = response_promise_stuff.reject;
    this._state = base.State.NEW;
    setTimeout(() => this.A_Enqueue());
    console.debug('BoxtrailRequest NEW ' + this._url);
  }

  key(): string {
    return `${this._request_type}#${urls.cacheKeyUrl(this._url)}`;
  }

  state(): base.State { return this._state; }

  change_state(new_state: base.State): void {
    console.debug(
      'BoxtrailRequest', base.State[this._state],
      '->', base.State[new_state], this._url);

    this._state = new_state;
  }

  check_state(allowable_existing_state: base.State|base.State[]): void {
    if (Array.isArray(allowable_existing_state)) {
      const allowables = allowable_existing_state as base.State[];

      if (!allowables.includes(this._state)) {
        const msg = 'BoxtrailRequest unexpected state: '
                  + base.State[this._state]
                  + ' but expecting one of ['
                  + allowables.map(a => base.State[a]).join(',')
                  + '] ' + this._url;

        console.error(msg);
        throw msg;
      }
    } else {
      const allowable = allowable_existing_state as base.State;
      this.check_state([allowable]);
    }
  }

  response(): Promise<IResponse<T>> { return this._response; }

  async A_Enqueue(): Promise<void> {
    this.check_state(base.State.NEW);
    this.change_state(base.State.ENQUEUED);

    // A cached result is answered here, without queueing for one of the
    // scheduler's slots: those can all be held by page loads waiting out the
    // delay between loads, and nothing from the cache should wait on that.
    if (!this._nocache && this._scheduler.isLive()) {
      try {
        const cached = await this._scheduler
                                 .cache()
                                 .get(
                                   this.key(),
                                   this._cache_policy.maxAgeMillis,
                                 ) as (T | null | undefined);

        if (
          cached != null &&
          (this._cache_policy.acceptCached?.(cached) ?? true)
        ) {
          return this.D_CacheHit(cached);
        }
      } catch (ex) {
        console.warn(ex);
      }
    }

    this._scheduler.schedule({
      task: () => { return this.B_Dequeued(); },
      priority: this._priority,
    });
  }

  async B_Dequeued(): Promise<void> {
    this.check_state(base.State.ENQUEUED);
    this.change_state(base.State.DEQUEUED);
    return this.C_Send();
  }

  async C_Send(): Promise<void> {
    this.check_state(base.State.DEQUEUED);
    const url_map = this._scheduler.overlay_url_map();

    if (Object.keys(url_map).length != 0) {
      return this.L_Overlaid();
    } else {
      try {
        await throttle.waitForTurn();
        if (!this._scheduler.isLive()) {
          // The scrape was stopped while we waited for a turn.
          setTimeout(() => this.G_Failed('scrape stopped'));
          return;
        }
        this.change_state(base.State.SENT);
        let evt: BoxtrailResponseEvent;
        try {
          evt = await this._fetcher.execute();
          throttle.noteResult(true);
        } catch (ex) {
          if (this._scheduler.isLive()) {
            throttle.noteResult(false);
          }
          throw ex;
        }
        // Deliberately schedule E_Response asynchronously rather than awaiting
        // H_Convert here: returning now lets RequestScheduler._execute() release
        // this concurrency slot before H_Convert (e.g. order_details) schedules
        // and awaits child requests, which would otherwise deadlock the 6-slot pool.
        setTimeout(() => this.E_Response(evt));
      } catch (ex) {
        if (typeof(ex) == 'string') {
          if (ex.toUpperCase().startsWith('TIMED OUT')) {
            setTimeout(() => this.F_TimedOut());
          } else {
            setTimeout(() => this.G_Failed(ex as string));
          }
        } else {
          setTimeout(() => this.G_Failed('unknown reason'));
        }
      }
    }
  }

  async L_Overlaid(): Promise<void> {
    const url_map: request_scheduler.string_string_map
                   = this._scheduler.overlay_url_map();

    if (this._url in url_map) {
      const response_text = url_map[this._url];

      const fake_event: BoxtrailResponseEvent = {
        target: {
          responseURL: this._url,
          responseText: response_text,
        }
      } as BoxtrailResponseEvent;

      setTimeout(() => this.E_Response(fake_event));
      return Promise.resolve();
    } else {
      const msg = 'url not found in overlay map: ' + this._url;
      setTimeout(() => this.G_Failed(msg));
      return Promise.reject(msg);
    }
  }

  async D_CacheHit(converted: T) {
    this.check_state(base.State.ENQUEUED);
    this.change_state(base.State.CACHE_HIT);
    this._from_cache = true;
    this._scheduler.stats().increment(stats.OStatsKey.CACHE_HIT_COUNT);
    setTimeout(() => this.IJK_Success(converted), 0);
  }

  E_Response(evt: BoxtrailResponseEvent) {
    this.check_state([base.State.SENT, base.State.DEQUEUED]);
    this.change_state(base.State.RESPONDED);
    this._arrived = true;
    request_log.arrived(this._request_type);
    this._scheduler.stats().increment(stats.OStatsKey.COMPLETED_COUNT);
    setTimeout(() => this.H_Convert(evt));
  }

  F_TimedOut() {
    this.check_state(base.State.SENT);
    this._scheduler.stats().increment(stats.OStatsKey.ERROR_COUNT);

    try {
      this._reject_response(this._url + ' timed out');
    } catch(ex) {
      console.error('rejection rejected for', this._url, 'after a timeout');
    }

    this.change_state(base.State.TIMED_OUT);
  }

  G_Failed(reason: string): void {
    this.check_state([
      base.State.SENT,
      base.State.DEQUEUED,
      base.State.RESPONDED,
    ]);

    this._scheduler.stats().increment(stats.OStatsKey.ERROR_COUNT);
    this.change_state(base.State.FAILED);

    try {
      this._reject_response(reason);
    } catch(ex) {
      console.error('rejection rejected for', this._url, 'with', reason);
    }
  }

  async H_Convert(evt: BoxtrailResponseEvent): Promise<void> {
    this.check_state(base.State.RESPONDED);

    const protected_converter = async (convertEvt: BoxtrailResponseEvent): Promise<T|null> => {
      try {
        console.debug(
          'protected_converter', this._debug_context, this._url,
          'priority', this._priority,
        );

        const t: T = await this._event_converter(convertEvt);
        return t;
      } catch (ex) {
        console.error(
          'event conversion failed for ',
          this._debug_context,
          this._url,
          ex
        );

        return null;
      }
    };

    const converted = await protected_converter(evt);

    if (converted == null) {
      setTimeout(() => this.G_Failed('conversion failed'));
      return;
    }

    this.change_state(base.State.CONVERTED);

    const cacheable =
      !this._nocache &&
      (this._cache_policy.shouldCache?.(converted) ?? true);

    if (cacheable) {
      setTimeout( () => this.J_Cached(converted) );
    } else {
      setTimeout( () => this.IJK_Success(converted) );
    }
  }

  async J_Cached(converted: T) {
    this.check_state(base.State.CONVERTED);
    await this._scheduler.cache().set(this.key(), converted);
    this.change_state(base.State.CACHED);
    setTimeout(() => this.IJK_Success(converted), 0);
  }

  IJK_Success(converted: T) {
    this.check_state(
      [base.State.CACHED, base.State.CACHE_HIT, base.State.CONVERTED]);

    const response: IResponse<T> = {
      query: this._url,
      result: converted,
    };

    try {
      this._resolve_response(response);
    } catch(ex) {
      console.warn(
        'While delivering response to ', this._url, ', caught: ', ex
      );

      try {
        this._reject_response(
          'resolve func threw, so rejecting instead for:' + this._url
        );
      } catch(rex) {
        console.error(
          'we are having a bad day - reject func threw after resolve, with:',
          rex
        );
      }
    }

    this._scheduler.stats().increment(stats.OStatsKey.COMPLETED_COUNT);
    this.change_state(base.State.SUCCESS);
  }
}

// Requests still in flight, per scheduler (i.e. per scrape), by cache key.
// A second identical request joins the first instead of fetching the page
// again; the cache can't help because neither has stored its result yet.
const inFlight = new WeakMap<
  request_scheduler.IRequestScheduler, Map<string, Promise<unknown>>
>();

export async function makeAsyncRequest<T>(
  url: string,
  request_type: string,
  fetcher: IFetcher,
  event_converter: EventConverter<T>,
  scheduler: request_scheduler.IRequestScheduler,
  priority: string,
  nocache: boolean,
  debug_context: string,
  cache_policy: CachePolicy<T> = {},
): Promise<T> {
  // Same key as BoxtrailRequest.key(), plus nocache so a request that must be
  // fresh never joins one that may come from the cache.
  const key = request_type + '#' +
    urls.cacheKeyUrl(urls.normalizeUrl(url, urls.getSite())) +
    (nocache ? '#nocache' : '');

  let pending = inFlight.get(scheduler);
  if (!pending) {
    pending = new Map();
    inFlight.set(scheduler, pending);
  }

  request_log.requested(request_type);

  const existing = pending.get(key);
  if (existing) {
    console.debug('joining in-flight request', key);
    const joined = existing as Promise<T>;
    joined.then(
      () => request_log.finished(request_type, 'shared'),
      () => request_log.finished(request_type, 'failed'),
    );
    return joined;
  }

  const req = new BoxtrailRequest(
    url,
    request_type,
    fetcher,
    event_converter,
    scheduler,
    priority,
    nocache,
    debug_context,
    cache_policy,
  );

  const result = req.response().then(response => response.result);
  result.then(
    () => request_log.finished(
      request_type, req._from_cache ? 'cached' : 'fetched', req._arrived),
    () => request_log.finished(request_type, 'failed', req._arrived),
  );
  pending.set(key, result);
  const requests = pending;
  const forget = () => requests.delete(key);
  result.then(forget, forget);
  return result;
}

export async function makeAsyncStaticRequest<T>(
  url: string,
  request_type: string,
  event_converter: EventConverter<T>,
  scheduler: request_scheduler.IRequestScheduler,
  priority: string,
  nocache: boolean,
  debug_context: string,
  cache_policy: CachePolicy<T> = {},
): Promise<T> {
  const fetcher = makeXHRTask(url, scheduler);

  return makeAsyncRequest(
    url,
    request_type,
    fetcher,
    event_converter,
    scheduler,
    priority,
    nocache,
    debug_context,
    cache_policy,
  );
}

export async function makeAsyncDynamicRequest<T>(
  url: string,
  request_type: string,
  event_converter: EventConverter<T>,
  readyXPath: string,
  scheduler: request_scheduler.IRequestScheduler,
  priority: string,
  nocache: boolean,
  debug_context: string,
  cache_policy: CachePolicy<T> = {},
  // Matches a loaded page that has nothing for readyXPath to find, so the
  // fetch needn't sit out its full wait: see iframeWorker.waitForXPathToMatch.
  emptyXPath: string = '',
): Promise<T> {
  console.log(`makeAsyncDynamicRequest(${url}, ${request_type}, ...) starting`);
  const fetcher = makeDynamicFetchTask(
    url, readyXPath, debug_context, emptyXPath);

  try {
    const result = await makeAsyncRequest(
      url,
      request_type,
      fetcher,
      event_converter,
      scheduler,
      priority,
      nocache,
      debug_context,
      cache_policy,
    );

    console.log(`makeAsyncDynamicRequest(${url}, ${request_type}, ...) complete`);
    return result;
  } catch(ex) {
    console.warn(`makeAsyncDynamicRequest(${url}, ${request_type}, ...) failed: ${ex}`);
    throw ex;
  }
}
