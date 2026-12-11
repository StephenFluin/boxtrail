/*
 * The order page loads are queued in: the scheduler takes the lowest string
 * first.
 *
 * Every order list page goes ahead of everything else, because nobody knows
 * how many orders (and so how much work) there are until the lists are read.
 * After that the report works through one order at a time: an order's detail,
 * payment, item and tracking pages share a priority, so the order is finished
 * and its pages let go of before the next one starts.
 */

export const LIST_PAGE = '0';

// Pages that belong to no particular order (a product's category): ahead of
// the orders, since some order is waiting on them.
export const ORDER_SHARED = '1';

export function forOrder(orderId: string | null | undefined): string {
  return `1 ${orderId || 'zzzz'}`;
}
