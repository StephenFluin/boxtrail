/*
 * Which of an order's extra pages the report being built will use. Pages it
 * won't show are never loaded: over a long history they are a large share of
 * the work.
 */

export type Needs = {
  // Payment pages: only the Orders report has a payments column.
  payments: boolean;
  // Tracking pages: each gives one package's carrier tracking number, shown
  // only with the shipment and tracking columns.
  tracking: boolean;
};

const EVERYTHING: Needs = {payments: true, tracking: true};

let current: Needs = EVERYTHING;

export function forReport(tableType: string, showShipmentInfo: boolean): Needs {
  return {
    payments: tableType == 'orders',
    tracking: showShipmentInfo,
  };
}

export function set(needs: Needs): void {
  current = {...needs};
}

export function get(): Needs {
  return current;
}
