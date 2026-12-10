/*
 * Some tests read real (anonymised) Amazon pages contributed by users.
 * That data is private, so it isn't in the repository; see DEVELOP.md.
 * Tests that need it use testWithData, which skips them when it's absent
 * instead of failing.
 */

import * as fs from 'fs';

export const PRIVATE_DATA_DIR = './src/tests/boxtrail_test_data';

export const hasPrivateData: boolean = fs.existsSync(PRIVATE_DATA_DIR);

// Looks up the global test() only when called, so this module can also be
// imported by the plain Node order-scraping tests, which have no test runner.
export function testWithData(
  name: string, fn: () => void | Promise<void>, timeout?: number,
): void {
  (hasPrivateData ? test : test.skip)(name, fn, timeout);
}
