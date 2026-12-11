/* Copyright(c) 2023 Philip Mulcahy. */

import * as business from './business';
import * as extraction from './extraction';
import * as order_header from './order_header';
import * as request from './request';
import * as request_scheduler from './request_scheduler';
import * as sprintf from 'sprintf-js';
import * as statistics from './statistics';
import * as urls from './url';
import * as priority from './priority';
import * as request_log from './request_log';
import * as util from './util';
import * as xpaths from './xpaths';

const ORDERS_CONTAINER_XPATH =
  '//div[contains(@class, "your-orders-content-container") '
  + 'or @id="ordersContainer" '
  + 'or @id="yourOrderInfoSection"]';

export interface AttributedUrl{
  template: string;
  url: string;
}

type headerPageUrlGenerator = (
  site: string,
  year: number,
  startOrderIndex: number,
) => Promise<AttributedUrl>;

// Once a year has settled (see the grace window below), its list pages never
// change, so they're cached with no expiry. Use "Clear cache" in the popup if
// Amazon ever does change them, e.g. after archiving orders.
// Arbitrary New Year's rollover grace window (31 days):
// Order list pagination is NOT static — every new order inserted at the top
// of a year shifts older orders onto later pages (startIndex=10, 20, ...).
// Caching pages 1+ for a year that is still receiving orders causes shifted
// orders to silently vanish when page 0 is fresh and page 1+ is stale.
// We therefore bypass the cache for the current calendar year, AND during the
// first 31 days of a new year (i.e. all of January) we also bypass the cache
// for the previous year so late Dec 31 orders, timezone boundary orders, or
// post-holiday adjustments aren't hidden by a stale December cache.
// The 31-day number itself is totally arbitrary — it has nothing to do with
// the 1/2/3-month UI buttons; it simply means "treat last year as still
// settling throughout January, then cache it permanently from February".
export const RECENT_YEAR_ROLLOVER_GRACE_MILLIS = 31 * 24 * 60 * 60 * 1000;

export type ListPageCachePolicy = {
  nocache: boolean;
  maxAgeMillis?: number;  // undefined: never expires
};

export function listPageCachePolicy(
  year: number,
  _startOrderIndex: number,
  now: Date = new Date(),
): ListPageCachePolicy {
  const graceCutoff = new Date(now.getTime() - RECENT_YEAR_ROLLOVER_GRACE_MILLIS);
  const recent = year >= graceCutoff.getFullYear();

  // A settled year's pages don't shift, so every page can be cached
  // permanently, including the first one.
  return {nocache: recent};
}

async function get_page_of_headers(
  site: string,
  year: number,
  urlGenerator: headerPageUrlGenerator,
  start_order_number: number, // zero based
  scheduler: request_scheduler.IRequestScheduler,
): Promise<OrderHeaderPageData> {
  const aUrl = await urlGenerator(site, year, start_order_number);
  const url = aUrl.url;
  const urlTemplate = aUrl.template;
  const pageReadyXpath = '//*[contains(@class, "yohtmlc-order-id")]';
  // The list container with no order cards in it: what a year (or a page past
  // the end of the list) with no orders looks like once it has loaded.
  const pageEmptyXpath =
    `${ORDERS_CONTAINER_XPATH}[not(${xpaths.order_card_xpath})]`;
  const cachePolicy = listPageCachePolicy(year, start_order_number);

  const pdp = request.makeAsyncDynamicRequest(
    url,
    'get_page_of_headers',
    (evt) => translateOrdersPage(evt, year.toString()),
    pageReadyXpath,
    scheduler,
    priority.LIST_PAGE,
    cachePolicy.nocache,
    `order_list_page.get_page_of_headers: ${start_order_number}`,  // context
    {
      maxAgeMillis: cachePolicy.maxAgeMillis,
      // A page with zero order cards may just be one that failed to render in
      // time; never cache it so later scrapes can try again.
      shouldCache: (pageData: OrderHeaderPageData) =>
        pageData.headers.length > 0,
    },
    pageEmptyXpath,
  ) as Promise<OrderHeaderPageData>;

  try {
    const pageData = await pdp;
    const headers = pageData.headers;
    const ids: string[] = headers.map(h => h.id);
    const idCount: number = ids.length;
    if (idCount > 0) {
      statistics.UrlStats.reportSuccess(urlTemplate, idCount);
    } else {
      statistics.UrlStats.reportFailure(urlTemplate);
    }

    console.debug(
      `get_page_of_headers fetched ${url} and discovered these ids: ${ids.join(', ')}`);

    return pageData;
  } catch (err) {
    console.warn(
      `get_page_of_headers blew up while fetching or processing: ${err}`);

    throw err;
  }
}

function dedupeHeaders(
  headers: order_header.IOrderHeader[]
): order_header.IOrderHeader[] {
  const deduped: order_header.IOrderHeader[] = [];
  const seen = new Set<string>();

  for (const h of headers) {
    if (seen.has(h.id)) {
      continue;
    }

    seen.add(h.id);
    deduped.push(h);
  }

  return deduped;
}

export type PageFetcher = (startOrderIndex: number) =>
  Promise<OrderHeaderPageData>;

export type PaginationOptions = {
  batchSize: number;  // pages fetched in parallel
  pageSize: number;  // orders per page
  retryDelayMillis: number;  // wait before a second try
  isLive: () => boolean;  // false once the scrape is aborted

  startIndex: number;  // order index to start from (Amazon's startIndex)
  firstBatchSize: number;  // pages in the first batch; later ones use batchSize

  // Stop after the first page holding one of these orders: everything from
  // there on is already known (an incremental top-up).
  knownIds: Set<string>;

  // Stop after the first page with an order older than this: the list is
  // newest first, so later pages are all older (a date-range report).
  stopBefore: Date | null;

  // Believe an empty first page without re-checking it, e.g. when this list
  // was empty last time too. Saves a slow retry on lists that stay empty.
  trustEmptyFirstPage: boolean;
};

export type PaginationResult = {
  headers: order_header.IOrderHeader[];
  failedPageIndices: number[];  // startOrderIndex of each page we couldn't get

  // If we gave up before the list ended (a whole batch failed): the
  // startOrderIndex of the first page we didn't get from there on. null if
  // the list ended normally or was aborted.
  truncatedAt: number | null;

  ended: boolean;  // reached the end of the list
  overlapped: boolean;  // stopped at an already-known order
  stoppedAtDate: boolean;  // stopped because of stopBefore
};

const DEFAULT_PAGINATION: PaginationOptions = {
  batchSize: 4,
  pageSize: 10,
  retryDelayMillis: 3000,
  isLive: () => true,
  startIndex: 0,
  firstBatchSize: 4,
  knownIds: new Set(),
  stopBefore: null,
  trustEmptyFirstPage: false,
};

/*
 * Fetch an order list page by page until it ends, or until it reaches an
 * already-known order or the start of a date range (see PaginationOptions).
 *
 * Without num-orders (previously embedded in HTML by Amazon) to tell us when
 * to stop, we fetch batchSize pages in parallel and stop at the first empty
 * page with no non-empty pages after it. Because a transient failure or slow
 * render can make a page fail or look empty (#360):
 * - a failed page is retried once after retryDelayMillis;
 * - an empty page is re-checked once after retryDelayMillis before trusting it;
 * - if orders follow an empty/failed page in the same batch, we record it in
 *   failedPageIndices and keep going rather than stopping early;
 * - if an entire batch fails, we stop and record truncatedAt.
 */
export async function fetchAllPages(
  fetchPage: PageFetcher,
  options: Partial<PaginationOptions> = {},
): Promise<PaginationResult> {
  const opts: PaginationOptions = {
    ...DEFAULT_PAGINATION,
    firstBatchSize: options.batchSize ?? DEFAULT_PAGINATION.batchSize,
    ...options,
  };
  const headers: order_header.IOrderHeader[] = [];
  const failedPageIndices: number[] = [];
  let truncatedAt: number | null = null;
  let ended = false;
  let overlapped = false;
  let stoppedAtDate = false;

  const pause = () => new Promise(r => setTimeout(r, opts.retryDelayMillis));

  async function tryOnce(
    index: number,
  ): Promise<OrderHeaderPageData | undefined> {
    if (!opts.isLive()) {
      return undefined;
    }

    try {
      return await fetchPage(index);
    } catch (ex) {
      console.warn(`order list page from order ${index} failed: ${ex}`);
      return undefined;
    }
  }

  async function tryAgain(
    index: number,
  ): Promise<OrderHeaderPageData | undefined> {
    if (!opts.isLive()) {
      return undefined;
    }

    await pause();

    if (!opts.isLive()) {
      return undefined;
    }

    console.log(`order list page from order ${index}: trying again`);
    return tryOnce(index);
  }

  const hasOrders = (p: OrderHeaderPageData | undefined): boolean =>
    p !== undefined && p.headers.length > 0;

  const overlapsKnown = (p: OrderHeaderPageData): boolean =>
    p.headers.some(h => opts.knownIds.has(h.id));

  const reachesStopDate = (p: OrderHeaderPageData): boolean =>
    opts.stopBefore !== null &&
    p.headers.some(h => h.date !== null && h.date < opts.stopBefore!);

  let nextOrderIndex = opts.startIndex;
  let batchSize = opts.firstBatchSize;

  while (opts.isLive()) {
    const indices: number[] = [];

    for (let i = 0; i < batchSize; i++) {
      console.log(
        `creating header page request for order: ${nextOrderIndex} onwards`
      );

      indices.push(nextOrderIndex);
      nextOrderIndex += opts.pageSize;
    }
    batchSize = opts.batchSize;

    const pages = await Promise.all(
      indices.map(async index => (await tryOnce(index)) ?? tryAgain(index))
    );

    if (!opts.isLive()) {
      break;
    }

    const lastWithOrders = pages.map(hasOrders).lastIndexOf(true);
    let stop = false;

    for (let i = 0; i < pages.length && !stop; i++) {
      if (!opts.isLive()) {
        break;
      }

      const index = indices[i];
      let page = pages[i];

      if (page === undefined) {
        failedPageIndices.push(index);
        continue;
      }

      if (!hasOrders(page)) {
        const trusted = opts.trustEmptyFirstPage &&
          index === opts.startIndex && lastWithOrders === -1;

        if (!trusted) {
          page = await tryAgain(index);
        }

        if (!opts.isLive()) {
          break;
        }

        if (!hasOrders(page)) {
          if (i < lastWithOrders) {
            // Orders come after it, so it isn't the end: we've lost it.
            failedPageIndices.push(index);
          } else {
            ended = true;
            stop = true;
          }

          continue;
        }
      }

      headers.push(...page!.headers);

      if (overlapsKnown(page!)) {
        overlapped = true;
        stop = true;
      } else if (reachesStopDate(page!)) {
        stoppedAtDate = true;
        stop = true;
      }
    }

    if (stop || !opts.isLive()) {
      break;
    }

    if (pages.every(p => p === undefined)) {
      truncatedAt = indices[0];

      console.warn(
        `giving up on order list at order ${truncatedAt}, after ` +
        `${failedPageIndices.length} failed pages`
      );

      break;
    }
  }

  return {
    headers, failedPageIndices, truncatedAt, ended, overlapped, stoppedAtDate,
  };
}

function reportFailedPages(
  year: number,
  results: PaginationResult[],
  scheduler: request_scheduler.IRequestScheduler,
): void {
  const failed = results.flatMap(r => r.failedPageIndices);
  const truncations = results
    .map(r => r.truncatedAt)
    .filter((t): t is number => t !== null);

  if (failed.length === 0 && truncations.length === 0) {
    return;
  }

  for (let i = 0; i < failed.length; i++) {
    scheduler.stats().increment(statistics.OStatsKey.LIST_PAGE_FAILURE_COUNT);
  }

  console.warn(
    `order_list_page.getHeaders(${year}): ${failed.length} failed page(s)` +
    ` [${failed.join(', ')}]` +
    (truncations.length > 0 ? `, truncated at [${truncations.join(', ')}]` : '')
  );
}

// What we last learned about one year's order list for one URL template
// (the main list, or one of the digital order lists), newest order first.
export type YearListSummary = {
  headers: order_header.IOrderHeader[];
  // true if headers is the whole list; false if it's only the newest part
  // (e.g. a "last 3 months" report stopped early).
  complete: boolean;
  savedAtMillis: number;
};

// An unsettled year's summary is only used for incremental top-ups, and is
// rebuilt from scratch after this long, to drop cancelled or archived orders.
export const CURRENT_YEAR_SUMMARY_MAX_AGE_MILLIS = 30 * 24 * 60 * 60 * 1000;

const DAY_MILLIS = 24 * 60 * 60 * 1000;

function summaryCacheKey(template: string, year: number): string {
  return `order_list_summary#${year}#${template}`;
}

// How many pages to fetch in the first batch of a top-up, from how often
// this list gets new orders: a quiet list needs only its first page.
export function topUpBatchSize(
  summary: YearListSummary,
  nowMillis: number,
  pageSize: number = 10,
  maxBatch: number = 4,
): number {
  const dated = summary.headers
    .map(h => h.date?.getTime())
    .filter((t): t is number => typeof t === 'number' && !isNaN(t));
  if (dated.length === 0) {
    return 1;
  }
  const spanDays = Math.max(
    30, (Math.max(...dated) - Math.min(...dated)) / DAY_MILLIS);
  const ordersPerDay = dated.length / spanDays;
  const daysSince = Math.max(0, nowMillis - summary.savedAtMillis) / DAY_MILLIS;
  const expectedNew = ordersPerDay * daysSince;
  return Math.min(maxBatch, Math.max(1, Math.ceil(expectedNew / pageSize)));
}

export type ListPlan =
  | { kind: 'use_cached' }
  | { kind: 'top_up'; firstBatchSize: number }
  | { kind: 'full' };

// Decide how to get a year's list given what's cached. Settled years with a
// complete summary need no fetching at all; anything else known is topped
// up from the newest page; with nothing known, fetch the whole list.
export function planListFetch(
  summary: YearListSummary | undefined,
  settled: boolean,
  nowMillis: number,
): ListPlan {
  if (!summary) {
    return { kind: 'full' };
  }
  if (settled && summary.complete) {
    return { kind: 'use_cached' };
  }
  // A partly known list is topped up too; getTemplateHeaders then carries
  // on past the known part if it needs older orders.
  return {
    kind: 'top_up',
    firstBatchSize: topUpBatchSize(summary, nowMillis),
  };
}

function oldestDate(headers: order_header.IOrderHeader[]): Date | null {
  const times = headers
    .map(h => h.date?.getTime())
    .filter((t): t is number => typeof t === 'number' && !isNaN(t));
  return times.length ? new Date(Math.min(...times)) : null;
}

/*
 * Get one year's order headers for one URL template, fetching as little as
 * possible:
 * - settled year already fully known: no fetching;
 * - otherwise known: fetch from the newest page until we reach a known order,
 *   then append what we knew (new orders only arrive at the top);
 * - if we still need older orders than we know (a whole year, or a range
 *   reaching further back), continue from just past the known orders: Amazon
 *   accepts any startIndex, so there's no need to re-walk the known pages;
 * - nothing known: fetch the list, stopping early for a date range.
 * A summary is saved whenever no pages failed, so the next report can do
 * the same.
 */
export async function getTemplateHeaders(
  fetchPage: PageFetcher,
  cacheKey: string,
  settled: boolean,
  stopBefore: Date | null,
  scheduler: request_scheduler.IRequestScheduler,
  options: Partial<PaginationOptions> = {},
  nowMillis: number = Date.now(),
): Promise<PaginationResult> {
  const cache = scheduler.cache();
  const live = { isLive: () => scheduler.isLive(), ...options };

  let summary: YearListSummary | undefined;
  try {
    summary = await cache.get(
      cacheKey,
      settled ? undefined : CURRENT_YEAR_SUMMARY_MAX_AGE_MILLIS,
    ) as YearListSummary | undefined;
  } catch (ex) {
    summary = undefined;
  }

  const plan = planListFetch(summary, settled, nowMillis);
  console.log(`order list ${cacheKey}: ${plan.kind}`);

  if (plan.kind === 'use_cached') {
    return {
      headers: summary!.headers,
      failedPageIndices: [],
      truncatedAt: null,
      ended: true,
      overlapped: false,
      stoppedAtDate: false,
    };
  }

  let headers: order_header.IOrderHeader[] = [];
  let complete = false;
  let failedPageIndices: number[] = [];
  let truncatedAt: number | null = null;
  let stoppedAtDate = false;

  if (plan.kind === 'top_up') {
    const known = summary!;
    const top = await fetchAllPages(fetchPage, {
      ...live,
      firstBatchSize: plan.firstBatchSize,
      knownIds: new Set(known.headers.map(h => h.id)),
      stopBefore,
      trustEmptyFirstPage: known.headers.length === 0,
    });
    failedPageIndices = top.failedPageIndices;
    truncatedAt = top.truncatedAt;

    if (top.overlapped) {
      headers = dedupeHeaders([...top.headers, ...known.headers]);
      complete = known.complete;
    } else {
      // Never reached a known order: the fresh pages are all we can trust.
      headers = top.headers;
      complete = top.ended;
      stoppedAtDate = top.stoppedAtDate;
    }
  } else {
    const full = await fetchAllPages(fetchPage, {
      ...live,
      firstBatchSize: 1,  // an empty list then costs one page, not a batch
      stopBefore,
    });
    headers = full.headers;
    complete = full.ended;
    failedPageIndices = full.failedPageIndices;
    truncatedAt = full.truncatedAt;
    stoppedAtDate = full.stoppedAtDate;
  }

  // Still missing older orders we need? Carry on from just past what we have.
  const oldest = oldestDate(headers);
  const needOlder = !complete && failedPageIndices.length === 0 &&
    truncatedAt === null && scheduler.isLive() && !stoppedAtDate &&
    (stopBefore === null || oldest === null || oldest >= stopBefore);
  if (needOlder && headers.length > 0) {
    const rest = await fetchAllPages(fetchPage, {
      ...live,
      startIndex: headers.length,
      stopBefore,
    });
    headers = dedupeHeaders([...headers, ...rest.headers]);
    complete = rest.ended;
    failedPageIndices = rest.failedPageIndices;
    truncatedAt = rest.truncatedAt;
    stoppedAtDate = rest.stoppedAtDate;
  }

  if (failedPageIndices.length === 0 && truncatedAt === null &&
      scheduler.isLive()) {
    const toSave: YearListSummary = { headers, complete, savedAtMillis: nowMillis };
    try {
      await cache.set(cacheKey, toSave);
    } catch (ex) {
      console.warn(`couldn't save order list summary ${cacheKey}: ${ex}`);
    }
  }

  return {
    headers,
    failedPageIndices,
    truncatedAt,
    ended: complete,
    overlapped: plan.kind === 'top_up',
    stoppedAtDate,
  };
}

async function readYearHeaders(
  site: string,
  year: number,
  scheduler: request_scheduler.IRequestScheduler,
  since: Date | null,
): Promise<order_header.IOrderHeader[]> {
  const settled = !listPageCachePolicy(year, 0).nocache;
  // Only the range's first year can stop early; later years are needed whole.
  const stopBefore = since !== null && since.getFullYear() === year
    ? since : null;

  async function safelyFetchHeadersForTemplate(
    urlGenerator: headerPageUrlGenerator
  ): Promise<PaginationResult> {
    try {
      const template = (await urlGenerator(site, year, 0)).template;
      return await getTemplateHeaders(
        (startOrderIndex) => get_page_of_headers(
          site, year, urlGenerator, startOrderIndex, scheduler,
        ),
        summaryCacheKey(template, year),
        settled,
        stopBefore,
        scheduler,
      );
    } catch (ex) {
      console.error('[ERROR] fetchHeadersForTemplate threw:', ex);
      return {
        headers: [], failedPageIndices: [], truncatedAt: null,
        ended: false, overlapped: false, stoppedAtDate: false,
      };
    }
  }

  const isBusinessAcct: boolean = await business.isBusinessAccount();

  const urlGenerators: headerPageUrlGenerator[] = isBusinessAcct ?
    [business.getOrderHeadersSequencePageURL] :
    selectTemplates(site).map(
      template => function(site, year, index) {
        const url = generateQueryString(site, year, index, template);
        return Promise.resolve({template, url});
      }
    );

  const presults = urlGenerators.map(ug => safelyFetchHeadersForTemplate(ug));
  const results = await util.get_settled_and_discard_rejects(presults);
  reportFailedPages(year, results, scheduler);
  const headers = results.flatMap(r => r.headers);
  const deduped = dedupeHeaders(headers);
  const filtered = deduped.filter(oh => oh.date?.getFullYear() == year);
  return filtered;
}

export async function getHeaders(
  site: string,
  year: number,
  scheduler: request_scheduler.IRequestScheduler,
  // For a date-range report: orders before this aren't needed.
  since: Date | null = null,
): Promise<order_header.IOrderHeader[]> {
  // Counted before anything is awaited, so every year's list is known to be
  // on its way before the first of them is read.
  request_log.listStarted();

  try {
    return await readYearHeaders(site, year, scheduler, since);
  } finally {
    request_log.listFinished();
  }
}

const BASE_URL_TEMPLATE = 'https://%(site)s/your-orders/orders?' + [
  'timeFilter=year-%(year)s',
  'startIndex=%(startOrderPos)s'
].join('&');

const BASE_DIGITAL_URL_TEMPLATE_0 = 'https://%(site)s/gp/legacy/order-history?' + [
  'opt=ab',
  'orderFilter=year-%(year)s',
  'startIndex=%(startOrderPos)s',
  'unifiedOrders=0',
  'digitalOrders=1',
  '_encoding=UTF8',
  'returnTo=',
].join('&');

const BASE_DIGITAL_URL_TEMPLATE_1 = BASE_URL_TEMPLATE +
  '&orderFilter=digital';

const TEMPLATE_BY_SITE: Map<string, string[]> = new Map<string, string[]>([
  ['www.amazon.ca', [BASE_URL_TEMPLATE + '&language=en_US']],
  ['www.amazon.co.jp', [BASE_URL_TEMPLATE]],
  ['www.amazon.co.uk', [BASE_URL_TEMPLATE]],
  ['www.amazon.com',
    [
      BASE_URL_TEMPLATE + '&language=en_US',
      BASE_DIGITAL_URL_TEMPLATE_0 + '&language=en_US',
      BASE_DIGITAL_URL_TEMPLATE_1 + '&language=en_US',
    ],
  ],
  ['www.amazon.com.au', [BASE_URL_TEMPLATE]],
  ['www.amazon.com.mx', [BASE_URL_TEMPLATE + '&language=en_US']],
  ['www.amazon.de', [BASE_URL_TEMPLATE + '&language=en_GB']],
  ['www.amazon.es', [BASE_URL_TEMPLATE + '&language=en_GB']],
  ['www.amazon.fr', [BASE_URL_TEMPLATE + '&language=en_GB']],
  ['www.amazon.in', [BASE_URL_TEMPLATE + '&language=en_GB']],
  ['www.amazon.it', [BASE_URL_TEMPLATE + '&language=en_GB']],
  ['other', [BASE_URL_TEMPLATE + '&language=en_US']],
]);

function selectTemplates(site: string): string[] {
  if (TEMPLATE_BY_SITE.has(site)) {
    return TEMPLATE_BY_SITE.get(site)!;
  } else {
    return TEMPLATE_BY_SITE.get('other')!;
  }
}

function generateQueryString(
  site: string,
  year: number,
  startOrderPos: number,
  template: string,
) {
  return sprintf.sprintf(
    template,
    {
      site: site,
      year: year,
      startOrderPos: startOrderPos,
    }
  );
}

type OrderHeaderPageData = {
  headers: order_header.IOrderHeader[],
};

function translateOrdersPage(
  evt: request.BoxtrailResponseEvent,
  period: string,  // log description of the period we are fetching orders for.
): OrderHeaderPageData {
  try {
    const opd = reallyTranslateOrdersPage(evt, period);
    return opd;
  } catch (ex) {
    console.error('translateOrdersPage caught ', ex);
    throw ex;
  }
}

function reallyTranslateOrdersPage(
  evt: request.BoxtrailResponseEvent,
  period: string,  // log description of the period we are fetching orders for.
): OrderHeaderPageData {
  const xhr = evt.target as XMLHttpRequest;
  const doc = util.parseStringToDOM(xhr.responseText);
  let ordersElem;

  try {
    ordersElem = extraction.findSingleNodeValue(
      ORDERS_CONTAINER_XPATH,
      doc.documentElement,
      'finding order list container for:' + period
    ) as HTMLElement;
  } catch(err) {
    const msg = 'Error: maybe you\'re not logged into ' +
                'https://' + urls.getSite() + '/gp/css/order-history ' +
                err;

    console.warn(msg);
    throw msg;
  }

  const order_elems: HTMLElement[] = extraction.findMultipleNodeValues(
    xpaths.order_card_xpath,
    ordersElem,
  ).map( node => <HTMLElement>node );

  if (!order_elems.length) {
    // Routine: a year with no orders of this kind, or the page after the
    // last page of a list.
    console.debug(
      'no order elements in converted order list page for ' + period + ': ' +
      xhr.responseURL
    );
  }

  const headers = order_elems.map(
    elem => order_header.extractOrderHeader(elem, xhr.responseURL));

  return {
    headers,
  };
}
