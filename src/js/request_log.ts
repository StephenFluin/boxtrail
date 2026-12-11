/*
 * Counts the current report's requests by kind (order details, payments,
 * tracking pages...) and outcome, so the progress panel can explain where
 * the requests are going without listing every one.
 */

export type Outcome = 'fetched' | 'cached' | 'shared' | 'failed';

export type Counts = {
  requested: number;
  arrived: number;  // pages Amazon has sent, finished with or not
  // Arrived but not finished: an order's detail page, say, isn't finished
  // until the tracking pages it led to are in too.
  working: number;
  fetched: number;  // loaded from Amazon, and finished with
  cached: number;   // answered from the cache
  shared: number;   // joined an identical request already in flight
  failed: number;
};

export type Row = {
  requestType: string;
  label: string;
  counts: Counts;
};

// Plain-English names, in the order a report usually works through them.
const LABELS: [string, string][] = [
  ['get_page_of_headers', 'Order list pages'],
  ['extractDetailPromise', 'Order detail pages'],
  ['fetch_payments', 'Payment pages'],
  ['get_items', 'Item list pages'],
  ['get_tracking_id', 'Tracking pages'],
  ['getCategoryForProduct', 'Product pages (for categories)'],
];

let byType = new Map<string, Counts>();

// Order lists (one per year and kind of order) being read, and read.
let listsStarted = 0;
let listsFinished = 0;

export function reset(): void {
  byType = new Map();
  listsStarted = 0;
  listsFinished = 0;
}

export function listStarted(): void {
  listsStarted += 1;
}

export function listFinished(): void {
  listsFinished += 1;
}

// True until every order list is read: until then nobody knows how many
// orders, and so pages, the report has to get through.
export function readingLists(): boolean {
  return listsFinished < listsStarted;
}

function countsFor(requestType: string): Counts {
  let counts = byType.get(requestType);
  if (!counts) {
    counts = {
      requested: 0, arrived: 0, working: 0,
      fetched: 0, cached: 0, shared: 0, failed: 0,
    };
    byType.set(requestType, counts);
  }
  return counts;
}

export function requested(requestType: string): void {
  countsFor(requestType).requested += 1;
}

// Amazon has sent the page; what it led to may still be on its way.
export function arrived(requestType: string): void {
  const counts = countsFor(requestType);
  counts.arrived += 1;
  counts.working += 1;
}

// hadArrived: this request was counted by arrived() earlier.
export function finished(
  requestType: string,
  outcome: Outcome,
  hadArrived: boolean = false,
): void {
  const counts = countsFor(requestType);
  counts[outcome] += 1;

  if (hadArrived) {
    counts.working -= 1;
  }
}

export function label(requestType: string): string {
  return LABELS.find(([t]) => t === requestType)?.[1] ?? 'Other pages';
}

export function done(counts: Counts): number {
  return counts.fetched + counts.cached + counts.shared + counts.failed;
}

// Pages that are in, whether or not everything they led to is.
export function loaded(counts: Counts): number {
  return done(counts) + counts.working;
}

// Pages asked for that aren't in yet.
export function waiting(counts: Counts): number {
  return Math.max(0, counts.requested - loaded(counts));
}

export function rows(): Row[] {
  const order = (t: string) => {
    const i = LABELS.findIndex(([known]) => known === t);
    return i === -1 ? LABELS.length : i;
  };
  return Array.from(byType.entries())
    .sort(([a], [b]) => order(a) - order(b))
    .map(([requestType, counts]) => ({
      requestType,
      label: label(requestType),
      counts: {...counts},
    }));
}
