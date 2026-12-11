/* Copyright(c) 2016-2020 Philip Mulcahy. */

// manifest.json injects this bundle into Amazon pages with all_frames: true,
// so it runs in three frame roles (dispatched in initialiseContentScript()):
//   1. Top-level Amazon page (!isIframe): owns scrape UI, scheduler, and table.
//   2. Boxtrail worker iframe (isWorker): requests and runs a single iframe task.
//   3. Foreign Amazon iframe (isIframe && !isWorker): exits immediately.

'use strict';

import * as boxtrail_order from './order';
import * as boxtrail_table from './table';
import * as banner from './banner';
import {dateToDateIsoString} from './date';
import * as eta from './eta';
import * as git_hash from '../generated/git_hash';
import * as iframeWorker from './iframe-worker';
import * as notice from './notice';
import * as periods from './periods';
import * as phases from './phases';
import * as pageType from './page_type';
import * as ports from './ports';
import * as report_needs from './report_needs';
import * as report_shell from './report_shell';
import * as request_log from './request_log';
import * as request_scheduler from './request_scheduler';
import { ScrapeSnapshot, ScrapeState } from './scrape';
import * as settings from './settings';
import * as signin from './signin';
import * as stats from './statistics';
import * as throttle from './throttle';
import * as transaction from './transaction';
import * as urls from './url';

let scheduler: request_scheduler.IRequestScheduler | null = null;
let stats_timeout: NodeJS.Timeout | null = null;
let activeScrapeId: string | null = null;
// Whether the active scrape is an export of the whole order history.
let activeScrapeIsFullPull = false;
const SITE: string = urls.getSite();
let _stats = new stats.Statistics();
// Which of an order's extra pages the active report loads.
let activeNeeds: report_needs.Needs = report_needs.get();

async function showShipmentInfo(): Promise<boolean> {
  try {
    return !!(await settings.getBoolean('show_shipment_info'));
  } catch (ex) {
    console.warn('could not read show_shipment_info', ex);
    return true;
  }
}

// Clock for the active scrape: time elapsed, and for order reports an
// estimate of the time left.
let timing: {
  startedAt: number,
  estimates: boolean,
  estimator: eta.Estimator,
  latest: eta.Estimate,
  interval: ReturnType<typeof setInterval>,
} | null = null;

function updateTiming(): void {
  if (!timing) {
    return;
  }

  const now = Date.now();
  timing.latest = timing.estimates
    ? eta.estimate(
      request_log.rows(), request_log.readingLists(), timing.estimator, now)
    : {kind: 'none'};
  banner.updateTiming(eta.describe(timing.startedAt, now, timing.latest));
}

function startTiming(startedAt: number, estimates: boolean): void {
  stopTiming();
  timing = {
    startedAt,
    estimates,
    estimator: new eta.Estimator(),
    latest: {kind: 'none'},
    interval: setInterval(updateTiming, 1000),
  };
  updateTiming();
}

// ending: how the run ended, if its panel stays up to say so.
function stopTiming(ending?: string): void {
  if (!timing) {
    return;
  }

  clearInterval(timing.interval);

  if (ending) {
    const ran = eta.formatDuration(Date.now() - timing.startedAt);
    banner.updateTiming(`${ending} after ${ran}`);
  }

  timing = null;
}

// For the popup: when the report should finish, null if not known yet.
function estimatedFinishAt(): number | null {
  return timing?.latest.kind == 'known' ? timing.latest.finishAtMillis : null;
}

function isCurrentScrape(scrapeId: string | undefined): boolean {
  if (!scrapeId) {
    return true;
  }
  return activeScrapeId === scrapeId;
}

function handleScrapeState(scrape: ScrapeSnapshot): void {
  const statusText = scrape.progress.phase
    ? `${scrape.label}: ${scrape.progress.phase}`
    : scrape.label;

  switch (scrape.state) {
    case ScrapeState.STARTING:
      activeScrapeId = scrape.id;
      activeScrapeIsFullPull = !!scrape.fullPull;
      report_shell.setPeriod(scrape.label);
      boxtrail_table.prepareForScrape(
        statusText, scrape.kind === 'orders', activeScrapeIsFullPull);
      startTiming(scrape.startedAt, scrape.kind === 'orders');
      break;
    case ScrapeState.RUNNING:
      if (activeScrapeId !== scrape.id) {
        activeScrapeId = scrape.id;
        activeScrapeIsFullPull = !!scrape.fullPull;
        report_shell.setPeriod(scrape.label);
        boxtrail_table.prepareForScrape(
          statusText, scrape.kind === 'orders', activeScrapeIsFullPull);
        startTiming(scrape.startedAt, scrape.kind === 'orders');
      } else {
        banner.updateBannerStatus(statusText);
      }
      break;
    case ScrapeState.COMPLETED:
      if (activeScrapeId === scrape.id) {
        activeScrapeId = null;
        activeScrapeIsFullPull = false;
        stopStatsTimeout();
        stopTiming();
        throttle.endScrape();
      }
      break;
    case ScrapeState.ABORTED:
      if (activeScrapeId === scrape.id) {
        activeScrapeId = null;
        activeScrapeIsFullPull = false;
        stopStatsTimeout();
        throttle.endScrape();
        banner.finishBanner(`${scrape.label}: cancelled`);
        stopTiming('Stopped');
      }
      break;
    case ScrapeState.FAILED:
      if (activeScrapeId === scrape.id) {
        activeScrapeId = null;
        activeScrapeIsFullPull = false;
        stopStatsTimeout();
        scheduler?.abort();
        throttle.endScrape();
        banner.finishBanner(
          scrape.error
            ? `${scrape.label}: failed (${scrape.error})`
            : `${scrape.label}: failed`
        );
        stopTiming('Failed');
      }
      break;
  }
}

function getScheduler(): request_scheduler.IRequestScheduler {
  if (!scheduler) {
    resetScheduler('unknown');
  }

  return scheduler!;
}

function stopStatsTimeout(): void {
  if (stats_timeout) {
    clearTimeout(stats_timeout);
    stats_timeout = null;
  }
}

function setStatsTimeout() {
  const sendStatsMsg = async () => {
    const rows = request_log.rows();
    // Only an order report has steps to describe.
    const progress = rows.length > 0
      ? phases.describe(
        rows, request_log.readingLists(), activeScrapeIsFullPull,
        activeNeeds)
      : null;

    await _stats.publish(
      ports.getBackgroundPort,
      getScheduler().purpose(),
      estimatedFinishAt(),
      progress?.summary,
    );

    if (progress) {
      boxtrail_table.updateProgressBar(progress.fraction);
      banner.updateSteps(progress.steps);
    }

    banner.updateBreakdown(rows);
  };

  stopStatsTimeout();

  stats_timeout = setTimeout(
    () => {
      setStatsTimeout();
      void sendStatsMsg();
    },
    2000
  );
}

function resetScheduler(purpose: string): void {
  if (scheduler) {
    scheduler.abort();
  }

  _stats = new stats.Statistics();
  request_log.reset();
  scheduler = request_scheduler.create(purpose, ports.getBackgroundPort, _stats);
  setStatsTimeout();
}

async function reportScrapeComplete(scrapeId: string | undefined): Promise<void> {
  if (!scrapeId) {
    return;
  }

  try {
    const bgPort = await ports.getBackgroundPort();
    bgPort?.postMessage({ action: 'scrape_complete', scrape_id: scrapeId });
  } catch (ex) {
    console.warn('failed to report scrape_complete', ex);
  }
}

// A full history export has had page after page fail: Amazon is refusing us
// (signed out, rate limited, or down). Stop, rather than keep asking.
async function giveUpOnFullPull(
  scrapeId: string | undefined,
  failures: number,
): Promise<void> {
  if (!isCurrentScrape(scrapeId)) {
    return;
  }

  const reason = `stopped after ${failures} Amazon pages in a row failed ` +
    'to load; what was fetched is saved, so check you are signed in, wait ' +
    'a while, and start the export again to carry on';

  console.warn('full history export:', reason);
  activeScrapeId = null;
  activeScrapeIsFullPull = false;
  stopStatsTimeout();
  scheduler?.abort();
  throttle.endScrape();
  banner.finishBanner(`Full history: ${reason}`);
  stopTiming('Stopped');

  try {
    const bgPort = await ports.getBackgroundPort();
    bgPort?.postMessage({
      action: 'scrape_failed',
      scrape_id: scrapeId,
      reason,
    });
  } catch (ex) {
    console.warn('failed to report scrape_failed', ex);
  }
}

async function fetchAndShowOrders(
  purpose: string,
  fetchOrders: (
    scheduler: request_scheduler.IRequestScheduler,
  ) => Promise<boxtrail_order.IOrder[]>,
  tableType: string,
  scrapeId?: string,
  fullPull = false,
): Promise<HTMLTableElement | undefined> {
  try {
    if (scrapeId && activeScrapeId !== scrapeId) {
      activeScrapeId = scrapeId;
    }

    resetScheduler(purpose);
    activeNeeds = report_needs.forReport(
      tableType, await showShipmentInfo());
    report_needs.set(activeNeeds);
    throttle.beginScrape(
      fullPull,
      failures => void giveUpOnFullPull(scrapeId, failures),
    );
    const orderPromises = fetchOrders(getScheduler());

    return await boxtrail_table.display(
      orderPromises,
      tableType,
      () => isCurrentScrape(scrapeId),
      fullPull,
    );
  } finally {
    await reportScrapeComplete(scrapeId);
  }
}

function fetchAndShowOrdersByYears(
  years: number[],
  tableType: string,
  scrapeId?: string,
  fullPull = false,
): Promise<HTMLTableElement | undefined> {
  return fetchAndShowOrders(
    fullPull ? 'full history' : years.join(', '),
    (sched) => boxtrail_order.getOrdersByYear(years, sched, () => true),
    tableType,
    scrapeId,
    fullPull,
  );
}

function fetchAndShowOrdersByRange(
  start_date: Date,
  end_date: Date,
  tableType: string,
  scrapeId?: string,
): Promise<HTMLTableElement | undefined> {
  console.info(`fetchAndShowOrdersByRange(${start_date}, ${end_date})`);
  const purpose =
    `${dateToDateIsoString(start_date)} -> ${dateToDateIsoString(end_date)}`;

  return fetchAndShowOrders(
    purpose,
    (sched) =>
      boxtrail_order.getOrdersByRange(
        start_date,
        end_date,
        sched,
        (d: Date | null): boolean => !!d && d >= start_date && d <= end_date,
      ),
    tableType,
    scrapeId,
  );
}

async function registerMessageHandler(
  handler: (msg: Record<string, unknown>) => void,
): Promise<chrome.runtime.Port | null> {
  ports.addMessageListener(msg => {
    try {
      handler(msg as Record<string, unknown>);
    } catch (ex) {
      console.error(`msg handler caught ${ex} while processing ${JSON.stringify(msg)}`);
    }
  });

  const bg_port = await ports.getBackgroundPort();
  if (!bg_port) {
    console.warn('no background port in registerMessageHandler()');
  }
  return bg_port;
}

async function initialiseIframeWorker(): Promise<void> {
  const bg_port = await registerMessageHandler(msg => {
    void iframeWorker.handleInstructionsResponse(msg);
  });

  if (bg_port) {
    void iframeWorker.requestInstructions(ports.getBackgroundPort);
  }
  console.log('inject.ts iframe worker registered with background port');
}

async function initialiseRootPage(): Promise<void> {
  await registerMessageHandler(handleMessageFromBackgroundToRootContentPage);
  console.log('inject.ts root page registered with background port');

  document.documentElement.setAttribute('data-boxtrail-extension-id', chrome.runtime.id);
  void periods.advertisePeriods();
}

function handleMessageFromBackgroundToRootContentPage(msg: Record<string, unknown>): void {
  const action = msg.action as string;
  switch(action) {
    case 'dump_order_detail':
      resetScheduler('dump_order_detail');
      boxtrail_table.dumpOrderDiagnostics(msg.order_id as string, getScheduler);
      break;
    case 'scrape_years':
      {
        const years = msg.years as number[] | undefined;
        const tableType = (msg.table_type as string) || 'orders';
        const scrapeId = msg.scrape_id as string | undefined;
        if (years) {
          void fetchAndShowOrdersByYears(
            years, tableType, scrapeId, msg.full_pull === true);
        } else {
          void reportScrapeComplete(scrapeId);
        }
      }
      break;
    case 'scrape_range':
      {
        const start_date: Date = new Date(msg.start_date as string);
        const end_date: Date = new Date(msg.end_date as string);
        const tableType = (msg.table_type as string) || 'orders';
        const scrapeId = msg.scrape_id as string | undefined;
        void fetchAndShowOrdersByRange(
          start_date,
          end_date,
          tableType,
          scrapeId,
        );
      }
      break;
    case 'start_iframe_worker':
      {
        const url = urls.normalizeUrl(msg.url as string, urls.getSite());
        iframeWorker.createIframe(url, msg.guid as string, msg.purpose as string);
      }
      break;
    case 'remove_iframe_worker':
      iframeWorker.removeIframeWorker(msg.guid as string);
      break;
    case 'transactions':
      {
        console.log('got transactions', msg.transactions);
        const scrapeId = msg.scrape_id as string | undefined;
        const autoExport = activeScrapeIsFullPull && isCurrentScrape(scrapeId);
        void (async () => {
          try {
            await boxtrail_table.display(
              Promise.resolve(msg.transactions as transaction.Transaction[]),
              'transactions',
              () => isCurrentScrape(scrapeId),
              autoExport,
            );
          } finally {
            await reportScrapeComplete(scrapeId);
          }
        })();
      }
      break;
    case 'clear_cache':
      notice.showNotificationBar(
        'Boxtrail extension\n\n' +
          'Cache cleared',
        document
      );
      break;
    case 'force_logout':
      signin.forceLogOut('https://' + SITE);
      break;
    case 'scrape_state':
      if (msg.scrape) {
        handleScrapeState(msg.scrape as ScrapeSnapshot);
      }
      break;
    case 'abort':
      activeScrapeId = null;
      activeScrapeIsFullPull = false;
      stopStatsTimeout();
      if (scheduler) {
        scheduler.abort();
      }
      throttle.endScrape();
      _stats = new stats.Statistics();
      break;
    default:
      console.debug('inject.ts ignoring msg.action: ' + action);
  }
}

async function initialiseContentScript(): Promise<void> {
  if (pageType.isIframe() && !pageType.isWorker()) {
    return;
  }

  console.log('Boxtrail content script initialising');
  console.log(git_hash.text());

  if (pageType.isWorker()) {
    await initialiseIframeWorker();
  } else {
    await initialiseRootPage();
  }
}

initialiseContentScript();
