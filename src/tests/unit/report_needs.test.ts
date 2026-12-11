'use strict';

import * as report_needs from '../../js/report_needs';

describe('report_needs.forReport', () => {
  test('only the Orders report needs payment pages', () => {
    expect(report_needs.forReport('orders', false).payments).toBe(true);
    expect(report_needs.forReport('items', false).payments).toBe(false);
    expect(report_needs.forReport('shipments', true).payments).toBe(false);
  });

  test('tracking pages follow the shipment and tracking columns', () => {
    expect(report_needs.forReport('items', false).tracking).toBe(false);
    expect(report_needs.forReport('items', true).tracking).toBe(true);
    expect(report_needs.forReport('orders', false).tracking).toBe(false);
  });

  test('everything is loaded until a report says otherwise', () => {
    expect(report_needs.get()).toEqual({payments: true, tracking: true});
  });
});
