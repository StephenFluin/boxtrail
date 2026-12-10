/* Copyright(c) 2026 Philip Mulcahy. */

'use strict';

import * as settings from '../../js/settings';

describe('settings.store serialization', () => {
  const origChrome = (globalThis as { chrome?: unknown }).chrome;

  afterEach(() => {
    if (origChrome === undefined) {
      delete (globalThis as { chrome?: unknown }).chrome;
    } else {
      (globalThis as { chrome?: unknown }).chrome = origChrome;
    }
  });

  test('serializes concurrent store calls so no updates are lost', async () => {
    const backing: Record<string, string> = {
      boxtrail_settings: JSON.stringify({ existing: true }),
    };

    (globalThis as { chrome?: unknown }).chrome = {
      runtime: { lastError: undefined },
      storage: {
        sync: {
          get: (key: string, cb: (entries: Record<string, unknown>) => void) => {
            const snapshot: Record<string, unknown> = {};
            if (key in backing) {
              snapshot[key] = backing[key];
            }
            setTimeout(() => cb(snapshot), 10);
          },
          set: (entries: Record<string, string>, cb: () => void) => {
            setTimeout(() => {
              Object.assign(backing, entries);
              cb();
            }, 10);
          },
        },
      },
    };

    await Promise.all([
      settings.storeBoolean('show_totals_in_csv', true),
      settings.storeString('boxtrail_table_type', 'shipments'),
      settings.storeBoolean('show_shipment_info', true),
    ]);

    const finalSettings = JSON.parse(backing.boxtrail_settings);
    expect(finalSettings).toEqual({
      existing: true,
      show_totals_in_csv: true,
      boxtrail_table_type: 'shipments',
      show_shipment_info: true,
    });
  });
});
