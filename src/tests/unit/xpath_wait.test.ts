'use strict';

import * as jsdom from 'jsdom';
import * as iframeWorker from '../../js/iframe-worker';
import * as ports from '../../js/ports';

const READY = '//*[contains(@class, "yohtmlc-order-id")]';
const EMPTY = '//div[@id="ordersContainer"][not(.//*[@id="orderCard"])]';

function makeDoc(body: string): Document {
  return new jsdom.JSDOM(
    `<!doctype html><html><body>${body}</body></html>`,
    {url: 'https://www.amazon.com/your-orders/orders'},
  ).window.document;
}

function setReadyState(doc: Document, state: string): void {
  Object.defineProperty(doc, 'readyState', {
    value: state,
    configurable: true,
  });
}

describe('waitForXPathToMatch', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(ports, 'getBackgroundPort').mockResolvedValue(
      {postMessage: () => {}} as unknown as chrome.runtime.Port);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function elapsedUntilSettled(
    p: Promise<boolean>,
    stepMillis: number = 500,
  ): Promise<{result: boolean, elapsed: number}> {
    let result: boolean | undefined = undefined;
    void p.then(r => { result = r; });
    let elapsed = 0;

    while (result === undefined && elapsed < 10 * 60 * 1000) {
      await vi.advanceTimersByTimeAsync(stepMillis);
      elapsed += stepMillis;
    }

    return {result: result!, elapsed};
  }

  test('matches as soon as the xpath is there', async () => {
    const doc = makeDoc('<span class="yohtmlc-order-id">1</span>');
    const {result, elapsed} = await elapsedUntilSettled(
      iframeWorker.waitForXPathToMatch(doc, READY));

    expect(result).toBe(true);
    expect(elapsed).toBe(500);
  });

  test('gives up after the full wait when nothing matches', async () => {
    const doc = makeDoc('<p>still loading</p>');
    const {result, elapsed} = await elapsedUntilSettled(
      iframeWorker.waitForXPathToMatch(doc, READY));

    expect(result).toBe(false);
    expect(elapsed).toBe(iframeWorker.XPATH_WAIT_MILLIS);
  });

  test('gives up early on a loaded page with no orders', async () => {
    const doc = makeDoc('<div id="ordersContainer"></div>');
    setReadyState(doc, 'complete');
    const {result, elapsed} = await elapsedUntilSettled(
      iframeWorker.waitForXPathToMatch(doc, READY, EMPTY));

    expect(result).toBe(false);
    expect(elapsed).toBeLessThanOrEqual(
      iframeWorker.EMPTY_SETTLE_MILLIS + 500);
  });

  test('does not trust an empty page that is still loading', async () => {
    const doc = makeDoc('<div id="ordersContainer"></div>');
    setReadyState(doc, 'loading');
    const {result, elapsed} = await elapsedUntilSettled(
      iframeWorker.waitForXPathToMatch(doc, READY, EMPTY));

    expect(result).toBe(false);
    expect(elapsed).toBe(iframeWorker.XPATH_WAIT_MILLIS);
  });

  test('finds orders that render while an empty page settles', async () => {
    const doc = makeDoc('<div id="ordersContainer"></div>');
    setReadyState(doc, 'complete');
    const p = iframeWorker.waitForXPathToMatch(doc, READY, EMPTY);

    await vi.advanceTimersByTimeAsync(1000);
    doc.getElementById('ordersContainer')!.innerHTML =
      '<div id="orderCard"><span class="yohtmlc-order-id">1</span></div>';

    const {result} = await elapsedUntilSettled(p);
    expect(result).toBe(true);
  });

  test('a throttled timer finishes on its first tick', async () => {
    // Chrome may run a background tab's timers only once a minute.
    const doc = makeDoc('<p>nothing here</p>');
    const {result, elapsed} = await elapsedUntilSettled(
      iframeWorker.waitForXPathToMatch(doc, READY), 60 * 1000);

    expect(result).toBe(false);
    expect(elapsed).toBe(60 * 1000);
  });
});
