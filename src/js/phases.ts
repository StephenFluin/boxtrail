/*
 * The steps a report goes through, and how far along each is, in words for
 * the progress panel and the popup.
 */

import * as eta from './eta';
import * as report_needs from './report_needs';
import * as request_log from './request_log';

export type StepState = 'done' | 'current' | 'upcoming';

export type Step = {
  name: string;
  detail: string;
  state: StepState;
};

export type Progress = {
  steps: Step[];
  // One line for the status text, e.g.
  // "step 2 of 3, loading orders (120 of 1,293 done)".
  summary: string;
  // How far through the pages known about so far, 0 to 1.
  fraction: number;
};

const LIST_PAGES = 'get_page_of_headers';
const DETAIL_PAGES = 'extractDetailPromise';

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const plural = (n: number, one: string, many: string) =>
  `${fmt(n)} ${n == 1 ? one : many}`;

export function describe(
  rows: request_log.Row[],
  readingLists: boolean,
  fullPull: boolean,
  needs: report_needs.Needs = {payments: true, tracking: true},
): Progress {
  const counts = (requestType: string) =>
    rows.find(r => r.requestType == requestType)?.counts;
  const lists = counts(LIST_PAGES);
  const details = counts(DETAIL_PAGES);

  const listPagesRead = lists ? request_log.done(lists) : 0;
  const orders = details?.requested ?? 0;
  const ordersDone = details ? request_log.done(details) : 0;
  const work = eta.workload(rows, readingLists);

  const current =
    readingLists || rows.length == 0 ? 1 : work.remaining > 0 ? 2 : 3;
  const state = (step: number): StepState =>
    step < current ? 'done' : step == current ? 'current' : 'upcoming';

  const found = plural(orders, 'order', 'orders') + ' found';
  let findDetail: string;

  if (current == 1) {
    findDetail = listPagesRead == 0 && orders == 0
      ? 'Reading your order list, a page at a time, to find every order.'
      : `${plural(listPagesRead, 'order list page', 'order list pages')} ` +
        `read · ${found} so far. Until this is done there's no telling ` +
        'how many orders there are, so no time left yet.';
  } else {
    findDetail = (
      listPagesRead > 0
        ? `${plural(listPagesRead, 'order list page', 'order list pages')} read`
        : 'Order list kept from last time'
    ) + ` · ${found}.`;
  }

  const extras = [
    ...(needs.payments ? ['a payment page'] : []),
    ...(needs.tracking ? ['a tracking page per package'] : []),
  ];
  const each = extras.length > 0
    ? `Each order needs its detail page and usually ${extras.join(' and ')}.`
    : 'Each order needs its detail page. Payment and tracking pages are ' +
      'skipped: this report doesn\'t show what they hold.';
  let loadDetail: string;

  if (current == 1) {
    loadDetail = ordersDone > 0
      ? `${fmt(ordersDone)} done already. ${each}`
      : each;
  } else if (current == 2) {
    loadDetail =
      `${fmt(ordersDone)} of ${plural(orders, 'order', 'orders')} done · ` +
      `about ${plural(work.remaining, 'page', 'pages')} still to load. ${each}`;
  } else {
    loadDetail = `${plural(orders, 'order', 'orders')} loaded.`;
  }

  const steps: Step[] = [
    {name: 'Find your orders', detail: findDetail, state: state(1)},
    {name: 'Load each order', detail: loadDetail, state: state(2)},
    {
      name: fullPull ? 'Save the CSV' : 'Show your table',
      detail: current == 3
        ? 'Putting it together now.'
        : 'Happens by itself once every order is loaded.',
      state: state(3),
    },
  ];

  const summary = [
    `step 1 of 3, finding your orders (${fmt(listPagesRead)} list pages ` +
      `read, ${fmt(orders)} orders so far)`,
    `step 2 of 3, loading orders (${fmt(ordersDone)} of ${fmt(orders)} done)`,
    'step 3 of 3, ' +
      (fullPull ? 'saving the CSV' : 'putting your table together'),
  ][current - 1];

  const total = work.done + work.remaining;

  return {steps, summary, fraction: total > 0 ? work.done / total : 0};
}
