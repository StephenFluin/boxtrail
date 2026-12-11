/* Copyright(c) 2025- Philip Mulcahy. */

/////////////////////////////////////////////////
// Get Transactions
/////////////////////////////////////////////////
//
//  ┌─────┐┌──────────┐┌───────┐┌──────┐┌──────┐
//  │POPUP││BACKGROUND││CONTENT││IFRAME││AMAZON│
//  └─┬───┘└─────┬────┘└───┬───┘└───┬──┘└───┬──┘
//    │          │         │        │       │
//    │ action!  │         │        │       │
//  1 ├────────►│││        │        │       │
//    │         │││ action!│        │       │
//  2 │         ││├──────►1│        │       │
//    │         │││        │ setup  │       │
//  3 │ remember│││        ├──────►1│       │
//    │ proposed│││        │        │       │
//    │ action  │││ what do│I do?   │       │
//  4 │         │││◄───────┼────────┤       │
//    │         │││        │        │       │
//    │         │││  here's│what    │       │
//  5 │         ││├────────┼───────►│ data? │
//  6 │          │         │        ├──────►│
//    │          │         │        │       │
//    │          │         │        │ data  │
//  7 │          │      results     │◄──────┤
//  8 │          │◄────────┼────────┤       │
//    │          │         │        │       │
//    │          │ display │        │       │
//  9 │          ├───────►1│        │       │
//    │          │         │        │       │
//    │          │ remove  │        │       │
//    │          │ iframe  │        │       │
// 10 │          ├───────►*│        │       │
//
// thanks https://asciiflow.com/
//
/////////////////////////////////////////////////
// Get Processed/Cooked HTML
/////////////////////////////////////////////////
//
//  ┌─────┐┌──────────┐┌───────┐┌──────┐┌──────┐
//  │POPUP││BACKGROUND││CONTENT││IFRAME││AMAZON│
//  └─┬───┘└─────┬────┘└───┬───┘└───┬──┘└───┬──┘
//    │          │         │        │       │
//  1 │          │  fetch! │        │       │
//    │         │││◄───────┤        │       │
//    │         │││        │        │       │
//    │         │││ fetch! │        │       │
//  2 │         ││├──────►1│        │       │
//    │         │││        │ setup  │       │
//  3 │ remember│││        ├──────►1│       │
//    │ proposed│││        │        │       │
//    │ action  │││ what do│I do?   │       │
//  4 │         │││◄───────┼────────┤       │
//    │         │││        │        │       │
//    │         │││  here's│what    │       │
//  5 │         ││├────────┼───────►│ data? │
//  6 │          │         │        ├──────►│
//    │          │         │        │       │
//    │          │         │        │ data  │
//  7 │          │      results     │◄──────┤
//  8 │          │◄────────┼────────┤       │
//    │          │         │        │       │
//    │          │ results │        │       │
//  9 │          ├───────►*│        │       │
//    │          │         │        │       │
//    │          │ remove  │        │       │
//    │          │ iframe  │        │       │
// 10 │          ├───────►*│        │       │
//
/////////////////////////////////////////////////

import * as extraction from './extraction';
import * as modal from './modal';
import * as pageType from './page_type';
import * as ports from './ports';
import * as throttle from './throttle';
import * as transaction from './transaction';

// How long fetchURL waits for its iframe worker to answer: the page has to
// load, and then waitForXPathToMatch may wait for up to 10s. In a background
// tab Chrome may run the worker's timers only once a minute, so allow for
// that too.
export const FETCH_URL_TIMEOUT_MILLIS = 120 * 1000;

const IFRAME_CLASS = 'boxtrail-iframe-worker';
const IFRAME_CONTAINER_CLASS = 'boxtrail-iframe-worker-container';
const IFRAME_BOX_ID = 'boxtrail-iframe-box';

export type IframeInstructionMessage =
  | { action: 'scrape_transactions'; client?: string; start_date?: string; end_date?: string; years?: string[]; scrape_id?: string; full_pull?: boolean }
  | { action: 'fetch_url'; url: string; xpath: string; guid: string; empty_xpath?: string };

export type FetchUrlResponseWithGuid = {
  action: 'fetch_url_response';
  guid: string;
  status: string;
  html: string;
  url: string;
};

async function relayToParent(msg: Record<string, unknown> | FetchUrlResponseWithGuid) {
  if (!pageType.isWorker()) {
    console.error(
      'Only an iframe worker can ask for a message to be relayed to its ' +
      'parent.');

    return;
  }

  const wrappedMsg = {
    action: 'relay_to_parent',
    msg,
  };

  const port = await ports.getBackgroundPort();

  if (!port) {
    console.warn('relayToParent has no port to post to');
  }

  port?.postMessage(wrappedMsg);
}

// Plain-English description of a worker's task, for the progress panel.
// The raw purpose strings are also used for control, so they stay as they
// are and are only translated for display.
export function describeTask(purpose: string): string {
  const listPage = purpose.match(/get_page_of_headers: (\d+)/);
  if (listPage) {
    const start = Number(listPage[1]);
    return start === 0
      ? 'Reading the first page of your order list'
      : `Reading your order list from order ${start + 1}`;
  }
  if (purpose === 'extract available years') {
    return 'Checking which years you have orders in';
  }
  if (purpose === 'get base orders page url') {
    return 'Finding your orders page';
  }
  if (purpose === 'scrape transactions' || purpose === 'transactions') {
    return 'Reading your card transactions';
  }
  if (purpose.startsWith('assembleDiagnostics')) {
    return 'Collecting troubleshooting details';
  }
  return 'Opening an Amazon page';
}

// (3) Called from the content page the iframe will be hosted by
export function createIframe(
  url: string,
  guid: string,
  purpose: string,  // only for display/debug: not for control.
): void {
  if (pageType.isWorker()) {
    console.error('cannot start iframe task from an iframe', guid);
  }

  console.log('starting iframe worker:', url);

  const container = document.createElement('div') as HTMLDivElement;
  container.setAttribute('class', IFRAME_CONTAINER_CLASS);
  getIframeContainer().appendChild(container);

  const appendChild = function (
    parent: Node, type: string, cls: string, text: string | null
  ): HTMLElement {
    const child = document.createElement(type);
    child.setAttribute('class', cls);

    if (text) {
      child.innerText = text;
    }

    parent.appendChild(child);
    return child;
  };

  const title = appendChild(
    container,
    'div',
    'boxtrail-iframe-worker-title',
    describeTask(purpose),
  );
  title.title = purpose;  // the raw task name, for debugging

  appendChild(
    appendChild(container, 'div', 'boxtrail-iframe-worker-link', null),
    'a',
    'boxtrail-iframe-worker-url',
    url
  ).setAttribute('href', url);

  appendChild(container, 'div', 'boxtrail-iframe-worker-guid', guid);

  // Q: Why not use the appendChild helper function as for the children above?
  // A: Because we'd lose control over when the embedded scripts start, and
  // they'd get confused (by, for example, not being able to see their guid).
  const iframe = document.createElement('iframe');
  iframe.setAttribute('class', IFRAME_CLASS);
  iframe.setAttribute('name', pageType.makeWorkerName(guid));
  iframe.setAttribute('src', url);
  container.appendChild(iframe);  // this seems to be when scripts start running

  console.log('createIframe created', guid);
}

// (4) Called from iframe worker to background
export async function requestInstructions(
  getBackgroundPort: () => Promise<chrome.runtime.Port | null>
): Promise<void> {
  const guid = pageType.getWorkerGuid();
  if (!guid) {
    console.warn('requestInstructions called without valid worker guid in window.name:', window.name);
    return;
  }

  const port = await getBackgroundPort();

  if (port) {
    port.postMessage({
      action: 'get_iframe_task_instructions',
      guid
    });
  } else {
    console.warn('got null background port in iframe-worker');
  }
}

export type FetchResponse = {
  url: string,
  html: string,
};

// (10) Remove existing iframe if one exists.
// Assumes that we are in the parent/enclosing content page.
export function removeIframeWorker(guid: string): void {
  if (pageType.isIframe()) {
    console.error('cannot remove worker iframe from an iframe', guid);
    return;
  }

  const candidates: HTMLCollectionOf<Element>
    = document.getElementsByClassName(IFRAME_CLASS);

  const workerName = pageType.makeWorkerName(guid);
  if (Object.prototype.hasOwnProperty.call(candidates, workerName)) {
    const iframe = candidates?.namedItem(workerName) as HTMLIFrameElement;
    const container = iframe.parentNode as HTMLDivElement;
    iframe.remove();
    container.remove();
    console.log(`removed iframe ${guid}`);
  }

  removeIframeContainerIfPresentAndEmpty();
}

// (10) Removee this iframe, by asking (via background) our parent to do so.
// Assumes that we are in an iframe worker.
function removeThisIframe(): void {
  if (!pageType.isIframe()) {
    console.error(
      'Cannot request removal if an iframe worker if we are not inside ' +
      '_that_ worker.'
    );

    return;
  }

  const guid = pageType.getWorkerGuid();
  if (!guid) {
    console.error('removeThisIframe called without valid worker guid in window.name:', window.name);
    return;
  }

  void relayToParent({
    action: 'remove_iframe_worker',
    url: document.URL,
    guid,
  } as Record<string, unknown>);

  console.log(`removeThisIframe ${guid}`);
}

/**
 * Use an iframe to fetch a URL, wait for its javascript to run (enough), and
 * then respond with the mutated HTML.
 *
 * @param url the URL whose HTML we desire.
 * @param xpath that will match when the HTML is properly "baked".
 * @param purpose visual note about why this execution task is active
 * @param timeoutMillis give up (and remove the iframe) after this long.
 * @param emptyXpath matches a loaded page that has nothing for xpath to find;
 *                   see waitForXPathToMatch.
 * @returns
 * @throws string: starts with "Timed out" if the worker never answered.
 */
export function fetchURL(
  url: string,
  xpath: string,
  purpose: string,
  timeoutMillis: number = FETCH_URL_TIMEOUT_MILLIS,
  emptyXpath: string = '',
): Promise<FetchResponse> {
  const guid: string = crypto.randomUUID();

  const requestMsg = {
    action: 'fetch_url',
    url,
    xpath,
    guid,
    purpose,
    empty_xpath: emptyXpath,
  };

  return new Promise<FetchResponse>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined = undefined;

    const listener = (msg: unknown) => {
      const response = msg as FetchUrlResponseWithGuid;
      if (response.action != 'fetch_url_response') {
        return;
      }

      if (response.guid != guid) {
        return;
      }

      finish();

      if (response.status != 'OK') {
        reject(response.status);
        return;
      }

      resolve({
        url,
        html: response.html,
      });
    };

    const finish = () => {
      clearTimeout(timer);
      ports.removeMessageListener(listener);
    };

    timer = setTimeout(() => {
      finish();

      if (!pageType.isIframe()) {
        removeIframeWorker(guid);
      }

      // request.ts treats a rejection starting with "Timed out" as a timeout.
      const msg = `Timed out after ${timeoutMillis}ms waiting for iframe ` +
                  `worker ${guid} to fetch ${url}`;

      console.warn(msg);
      reject(msg);
    }, timeoutMillis);

    ports.getBackgroundPort().then((port) => {
      if (!port) {
        finish();
        reject('Could not obtain background port');
        return;
      }

      ports.addMessageListener(listener);
      port.postMessage(requestMsg);
      console.log('fetchURL requested', url, xpath, guid);
    }).catch((ex) => {
      console.error('failed to post message to background script', ex);
      finish();
      reject(ex);
    });
  });
}

export async function handleInstructionsResponse(msg: unknown): Promise<void> {
  if (!pageType.isWorker()) {
    console.error('cannot start iframe task from outside an iframe');
  }

  const typedMsg = msg as IframeInstructionMessage;
  const action = typedMsg.action;

  switch (action) {
    case 'scrape_transactions':
      {
        const scrapeId = typedMsg.scrape_id;
        const delay = typedMsg.full_pull
          ? await throttle.delayChoice()
          : 'none';
        const pageGapMillis = () => throttle.gapMillis(delay);
        let published = false;
        try {
          if (pageType.isSignInPage(document.URL)) {
            console.warn(
              'scrape_transactions was redirected to sign-in:', document.URL
            );
          } else if (
            Object.prototype.hasOwnProperty.call(typedMsg, 'start_date') &&
            Object.prototype.hasOwnProperty.call(typedMsg, 'end_date')
          ) {
            const dateMessage = typedMsg as { start_date: string; end_date: string; client?: string };
            const startDate = new Date(dateMessage.start_date);
            const endDate = new Date(dateMessage.end_date);
            published = await transaction.reallyScrapeAndPublish(
              ports.getBackgroundPort,
              startDate,
              endDate,
              typedMsg.client ?? '',
              scrapeId,
              pageGapMillis,
            );
          } else if (Object.prototype.hasOwnProperty.call(typedMsg, 'years')) {
            const years = (typedMsg.years as string[]).map(ys => +ys).sort();
            const minYear = years.at(0)!;
            const maxYear = years.at(-1)!;
            const startDate = new Date(minYear, 0);
            const endDate = new Date(maxYear, 11, 31, 23, 59, 59, 999);

            published = await transaction.reallyScrapeAndPublish(
              ports.getBackgroundPort,
              startDate,
              endDate,
              typedMsg.client ?? '',
              scrapeId,
              pageGapMillis,
            );
          }
        } finally {
          if (scrapeId && !published) {
            try {
              const port = await ports.getBackgroundPort();
              port?.postMessage({
                action: 'scrape_complete',
                scrape_id: scrapeId,
              });
            } catch (ex) {
              console.warn('failed to report transaction scrape_complete', ex);
            }
          }
          removeThisIframe();
        }
      }
      break;
    case 'fetch_url':
      {
        const completionXPath: string = typedMsg.xpath;
        const guid: string = typedMsg.guid;

        const respond = async (html: string, status: string) => {
          await relayToParent({
            action: 'fetch_url_response',
            url: typedMsg.url,
            html,
            guid,
            status,
          });

          await removeThisIframe();
        };

        if (pageType.isSignInPage(document.URL)) {
          const msg = `fetch_url for ${typedMsg.url} was redirected to ` +
                      `sign-in: ${document.URL}`;
          console.warn(msg);
          await respond('', msg);
          break;
        }

        if (typedMsg.url != document.documentURI) {
          console.log(
            'fetch_url redirected from', typedMsg.url, 'to', document.documentURI
          );
        }

        let html = '';
        let status = 'OK';

        try {
          html = await getBakedHtml(
            typedMsg.url, completionXPath, typedMsg.empty_xpath ?? '');
        } catch (ex) {
          status = ex as string;
        }

        await respond(html, status);
      }
      break;
    default:
      console.warn(
        'iframe-worker.handleInstructionsResponse cannot handle', typedMsg);
  }
}

/**
 * Return the div that contains any iframe workers.
 * If it doesn't already exist, create it.
 * @returns HTMLDivElement
 */
function getIframeContainer(): HTMLDivElement {
  const existing = document.getElementById(IFRAME_BOX_ID);

  if (existing) {
    return existing as HTMLDivElement;
  }

  const newOne: HTMLDivElement = document.createElement('div');
  newOne.setAttribute('id', IFRAME_BOX_ID);
  modal.workerSlot().appendChild(newOne);

  return newOne;
}

function removeIframeContainerIfPresentAndEmpty(): void {
  const existing = document.getElementById(IFRAME_BOX_ID);

  if (existing) {
    const empty = existing.children.length == 0;

    if (empty) {
      existing.remove();
      console.log('removed iframe worker box');
    }
  }

  modal.removeIfEmpty();
}

// How long waitForXPathToMatch waits for its xpath before giving up.
export const XPATH_WAIT_MILLIS = 10 * 1000;

// How long a fully loaded page must keep matching emptyXpath before
// waitForXPathToMatch believes it really has nothing to show.
export const EMPTY_SETTLE_MILLIS = 2 * 1000;

const XPATH_POLL_MILLIS = 500;

/**
 * Waits for xpath to match the document.
 * If it doesn't match for long enough, the function gives up + returns false.
 * If it matches, it immediately returns true.
 *
 * Time is measured by the clock, not by counting timer ticks, and the
 * document is also re-checked whenever it changes or finishes loading: Chrome
 * slows timers in a background tab to as little as one tick a minute, which
 * used to stretch this wait far past the caller's own timeout.
 *
 * @param doc - the doc we're observing.
 * @param xpath - xpath string to attempt matching. If empty then match after
 *                timing out.
 * @param emptyXpath - optional xpath that matches when the page has loaded
 *                     with nothing for xpath to find (e.g. an order list for
 *                     a year with no orders). Once the document has finished
 *                     loading and this has matched for EMPTY_SETTLE_MILLIS,
 *                     we give up early rather than sit out the full wait.
 * @returns boolean: true for matched, false for gave up.
 */
export function waitForXPathToMatch(
  doc: HTMLDocument,
  xpath: string,
  emptyXpath: string = '',
): Promise<boolean> {
  const url = doc.documentURI;
  const startMillis = Date.now();
  let emptySinceMillis: number | null = null;
  let lastCheckMillis = 0;

  // Asks for the port each time: it disconnects if the service worker
  // restarts, and getBackgroundPort reconnects. A missed keepalive is
  // harmless, so it never breaks the page load.
  function sendKeepAlive() {
    void ports.getBackgroundPort().then(port => {
      try {
        port?.postMessage({ action: 'keepalive' });
      } catch (ex) {
        console.debug('waitForXPathToMatch keepalive failed:', ex);
      }
    });
  }

  function matches(candidate: string): boolean {
    if (candidate == '') {
      return false;
    }

    try {
      return extraction.findSingleNodeValue(
        candidate,
        doc.documentElement,
        'waitForXPathToMatch'
      ) != null;
    } catch (_ex) {
      // findSingleNodeValue throws when it finds nothing.
      return false;
    }
  }

  // undefined: keep waiting.
  function verdict(): boolean | undefined {
    const now = Date.now();
    lastCheckMillis = now;

    if (matches(xpath)) {
      console.log(`waitForXPathToMatch matched ${url} ${xpath}`);
      return true;
    }

    if (now - startMillis >= XPATH_WAIT_MILLIS) {
      if (xpath == '') {
        return true;
      }

      // Expected, e.g. for the empty page after the last page of a list, so
      // not a warning; callers decide whether it matters.
      console.log('waitForXPathToMatch gave up waiting', url, xpath);
      return false;
    }

    if (doc.readyState == 'complete' && matches(emptyXpath)) {
      emptySinceMillis ??= now;

      if (now - emptySinceMillis >= EMPTY_SETTLE_MILLIS) {
        console.log('waitForXPathToMatch found an empty page', url, xpath);
        return false;
      }
    } else {
      emptySinceMillis = null;
    }

    return undefined;
  }

  return new Promise<boolean>((resolve) => {
    let observer: MutationObserver | undefined = undefined;

    const check = () => {
      const result = verdict();

      if (result === undefined) {
        return;
      }

      clearInterval(timer);
      observer?.disconnect();
      doc.removeEventListener('readystatechange', check);
      sendKeepAlive();
      resolve(result);
    };

    const timer = setInterval(() => {
      sendKeepAlive();
      check();
    }, XPATH_POLL_MILLIS);

    // Not slowed down in a background tab, unlike the timer.
    if (typeof MutationObserver != 'undefined' && doc.documentElement) {
      observer = new MutationObserver(() => {
        if (Date.now() - lastCheckMillis >= XPATH_POLL_MILLIS / 2) {
          check();
        }
      });

      observer.observe(
        doc.documentElement, {childList: true, subtree: true});
    }

    doc.addEventListener('readystatechange', check);
    sendKeepAlive();
  });
}

/**
 * Fetch a url into the iframe, and then poll for the xpath to match.
 * Q: Why might we need to wait?
 * A: To allow site javascript to run, mutating the document.
 * @param url - xpath string to attempt matching.
 * @param completionXPath - xpath string to attempt matching. If empty, then
 * completion is deemed after 10s.
 * @param emptyXPath - see waitForXPathToMatch.
 * @returns string: "baked" html.
 * @throws string: comments on failure.
 */
async function getBakedHtml(
  url: string,
  completionXPath: string,
  emptyXPath: string = '',
): Promise<string> {
  console.log(`getBakedHtml(${url}, ${completionXPath}) starting`);
  await waitForXPathToMatch(document, completionXPath, emptyXPath);
  const bakedHtml = document.documentElement.outerHTML;

  if (bakedHtml == '') {
    console.warn(
      'getBakedHtml returning empty string for', url, completionXPath);
  } else {
    console.log(`getBakedHtml(${url}, ${completionXPath}) complete`);
  }

  return bakedHtml;
}
