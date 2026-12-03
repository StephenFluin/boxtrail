/*
 * Counts the current report's requests by kind (order details, payments,
 * tracking pages...) and outcome, so the progress panel can explain where
 * the requests are going without listing every one.
 */

export type Outcome = 'fetched' | 'cached' | 'shared' | 'failed';

export type Counts = {
  requested: number;
  fetched: number;  // loaded from Amazon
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

export function reset(): void {
  byType = new Map();
}

function countsFor(requestType: string): Counts {
  let counts = byType.get(requestType);
  if (!counts) {
    counts = {requested: 0, fetched: 0, cached: 0, shared: 0, failed: 0};
    byType.set(requestType, counts);
  }
  return counts;
}

export function requested(requestType: string): void {
  countsFor(requestType).requested += 1;
}

export function finished(requestType: string, outcome: Outcome): void {
  countsFor(requestType)[outcome] += 1;
}

export function label(requestType: string): string {
  return LABELS.find(([t]) => t === requestType)?.[1] ?? 'Other pages';
}

export function done(counts: Counts): number {
  return counts.fetched + counts.cached + counts.shared + counts.failed;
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
