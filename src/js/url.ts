/* Copyright(c) 2020 Philip Mulcahy. */

'use strict';

export function getSite(): string {
  if ( typeof( window ) === 'undefined' ) {
    return 'www.boxtrailexample.com';
  }

  const href = window.location.href;
  const regex = new RegExp('https:\\/\\/(www\\.amazon\\.[^\\/]+)');
  const executed = regex.exec(href);

  if (!executed || executed.length < 1) {
    // Expected on Boxtrail's own pages, such as the popup.
    if (!href.startsWith('chrome-extension://')) {
      console.warn('didn\'t get a match for site from: ' + href);
    }
    return 'www.boxtrailexample.com';
  }

  const stem = executed[1];
  return stem;
}

function notEmpty<TValue>(value: TValue | null | undefined): value is TValue {
  return value !== null && value !== undefined;
}

export function stripSite(url: string): string {
  const removeRegEx = new RegExp('.*://[^/]*amazon[^/]+');
  const stripped = url.replace(removeRegEx, '');
  return stripped;
}

export function stripHashSuffix(url: string): string {
  const removeRegEx = new RegExp('#[/0-9A-Za-z]+$');
  const trimmed = url.replace(removeRegEx, '');
  return trimmed;
}

export function orderDetailUrlFromListElement(
  elem: HTMLElement,
  orderId: string,
  site: string
): string {
  const patterns: string[] = ['order-detail', 'order-summary'];
  const matching_urls: string[] = Array.from(elem.querySelectorAll('a'))
    .filter( a => a.hasAttribute('href') )
    .map( a => a.getAttribute('href') )
    .filter( notEmpty )
    .filter(
      url => patterns.map(
        pattern => (url && url.includes(pattern))
      ).some( matches => matches )
    );
  if ( matching_urls.length) {
    const url_suffix = matching_urls[0];
    return normalizeUrl(url_suffix, site);
  }
  console.warn(
    'could not find order detail url for ' + orderId +
    ' so we are inventing one');
  return getDefaultOrderDetailUrl(orderId, site);
}

export function getDefaultOrderDetailUrl(orderId: string, site: string) {
  const suffix = '/your-orders/order-details?orderID=' + orderId;
  return normalizeUrl(suffix, site);
}

export function getOrderPaymentUrl(orderId: string, site: string) {
  if ( !orderId ) {return 'N/A';}
  const suffix = orderId.startsWith('D') ?
    '/gp/digital/your-account/order-summary.html' +
      '?ie=UTF8&orderID=' + orderId + '&print=1&' :
    '/gp/css/summary/print.html' +
      '/ref=oh_aui_ajax_pi?ie=UTF8&orderID=' + orderId;
  return normalizeUrl(suffix, site);
}

// Query parameters Amazon adds for its own click tracking. They don't change
// what a page shows, but they do change between visits.
const TRACKING_PARAM = /^(ref_?|pd_rd_.*|pf_rd_.*|qid|sr|crid|sprefix|dib|dib_tag|content-id|_encoding)$/;

// A stable identity for a page, for use as a cache key. Amazon's links carry
// tracking such as /ref=ppx_yo_dt_b_order_details_o00 (o00 being the order's
// position in the list, which changes as new orders arrive) and ?ref_=...;
// keying the cache on those made repeat reports miss pages they already had.
export function cacheKeyUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (_ex) {
    return url;
  }
  parsed.pathname = parsed.pathname.replace(/\/ref=[^/]*/g, '');
  const kept = Array.from(parsed.searchParams.entries())
    .filter(([name]) => !TRACKING_PARAM.test(name))
    .sort(([a], [b]) => a.localeCompare(b));
  parsed.search = new URLSearchParams(kept).toString();
  parsed.hash = '';
  return parsed.toString();
}

export function normalizeUrl(url: string, site: string): string {
  if (!url.startsWith('https://')) {
    if(!url.startsWith(site)) {
      url = site + url;
    }
    url = 'https://' + url;
  }
  return url;
}
