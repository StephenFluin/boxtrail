/* Copyright(c) 2019 Philip Mulcahy. */

'use strict';

import $ from 'jquery';
import * as eta from './eta';
import * as settings from './settings';
import * as throttle from './throttle';
import * as util from './util';
import * as git_hash from '../generated/git_hash';
import * as periods from './periods';
import { ScrapeSnapshot, ScrapeState } from './scrape';

interface BackgroundMessage {
  action: string;
  statistics?: Record<string, number>;
  purpose?: string;
  finish_at?: number | null;
  active_label?: string;
  scrape?: ScrapeSnapshot;
}

type StatusTone = 'idle' | 'running' | 'success' | 'error';

// What each report gives you, shown under the report picker. The examples
// all use the same order so the reports are easy to compare.
const TABLE_TYPE_HINTS: Record<string, {summary: string, example: string}> = {
  items: {
    summary: 'One row per product line, with quantity, unit price, ' +
      'description and ASIN. Best for finding what you bought.',
    example: 'An order of a kettle and two mugs, sent in two boxes, is ' +
      '2 rows: the kettle, $34.99, and the mugs, 2 × $9.99.',
  },
  orders: {
    summary: 'One row per order, with its date, total, shipping, tax, ' +
      'refunds and payment method. Best for totals and budgeting.',
    example: 'The kettle and two mugs order is 1 row, with the order ' +
      'total of $54.97.',
  },
  shipments: {
    summary: 'One row per package, with delivery status and tracking ' +
      'number. Best for checking deliveries.',
    example: 'The kettle and two mugs order is 2 rows, one for each box ' +
      'and its tracking number.',
  },
  transactions: {
    summary: 'One row per card charge or refund, with the date, amount, ' +
      'card and linked orders. Best for matching your card statement. ' +
      'Amazon keeps less history for these than for orders.',
    example: 'The kettle and two mugs order may be 2 rows if Amazon ' +
      'charged your card once per box.',
  },
};

let scraping = false;

// Years Amazon has orders for, as last shown in the period buttons.
let knownYears: number[] = [];

function updateFullPullButton(): void {
  $('#boxtrail_full_pull_start').prop(
    'disabled', scraping || knownYears.length == 0);
}

$(document).ready(function() {
  $('body').on(
    'click',
    'a',
    function(event: JQuery.ClickEvent) {
      const a: HTMLAnchorElement = event.currentTarget as HTMLAnchorElement;
      const href: string|null = a.getAttribute('href');
      if (href !== null && typeof(href) != 'undefined') {
        chrome.tabs.create({url: href});
      }
      return false;
    }
  );
});

function setStatus(tone: StatusTone, text: string, phase: string = ''): void {
  console.log('setStatus', tone, text, phase);
  $('#boxtrail_info').attr('data-tone', tone);
  $('#boxtrail_state').text(text);
  $('#boxtrail_phase').text(phase);
}

function capitalise(s: string): string {
  return s.length ? s[0].toUpperCase() + s.slice(1) : s;
}

function updateProgress(stats: Record<string, number> | null): void {
  const meter = $('#boxtrail_progress');
  const n = (k: string) => stats?.[k] ?? 0;
  const total = n('COMPLETED_COUNT') + n('RUNNING_COUNT') + n('QUEUED_COUNT');
  if (!scraping || total == 0) {
    meter.addClass('hidden');
    return;
  }
  const percent = Math.round(100 * n('COMPLETED_COUNT') / total);
  meter.removeClass('hidden').attr('aria-valuenow', String(percent));
  meter.children().first().css('width', `${percent}%`);
}

// Clock for the running report: when it started and, once the Amazon tab
// has worked it out, when it should finish.
let timing: {
  startedAt: number,
  finishAt: number | null,
  interval: ReturnType<typeof setInterval>,
} | null = null;

function updateTiming(): void {
  if (!timing) {
    $('#boxtrail_timing').text('');
    return;
  }
  $('#boxtrail_timing').text(eta.describe(
    timing.startedAt,
    Date.now(),
    timing.finishAt === null
      ? {kind: 'none'}
      : {kind: 'known', finishAtMillis: timing.finishAt},
  ));
}

function startTiming(startedAt: number): void {
  if (timing?.startedAt === startedAt) {
    return;
  }
  stopTiming();
  timing = {
    startedAt,
    finishAt: null,
    interval: setInterval(updateTiming, 1000),
  };
  updateTiming();
}

function stopTiming(): void {
  if (timing) {
    clearInterval(timing.interval);
    timing = null;
  }
  updateTiming();
}

function setScraping(isScraping: boolean): void {
  scraping = isScraping;
  if (!isScraping) {
    updateProgress(null);
    stopTiming();
  }
  $('#boxtrail_stop').toggleClass('hidden', !isScraping);
  $('#boxtrail_clear_cache, #boxtrail_force_logout').prop('disabled', isScraping);
  updateFullPullButton();
  $('.boxtrail_year_button, .boxtrail_months_button').prop('disabled', isScraping);
}

function activateIdle(): void {
  setScraping(false);
}

function activateScrapingUI(label: string, phase: string = ''): void {
  if (!scraping) {
    $('#boxtrail_statistics').text('');
  }
  setScraping(true);
  setStatus(
    'running',
    label ? `Building report: ${label}` : 'Building report',
    capitalise(phase),
  );
}

function showNormalPage(): void {
  $('.boxtrail_control_page').removeClass('hidden');
}

function handleScrapeState(scrape: ScrapeSnapshot): void {
  switch (scrape.state) {
    case ScrapeState.STARTING:
    case ScrapeState.RUNNING:
      activateScrapingUI(scrape.label, scrape.progress.phase);
      startTiming(scrape.startedAt);
      break;
    case ScrapeState.COMPLETED:
      activateIdle();
      setStatus(
        'success',
        `Report ready: ${scrape.label}`,
        'It is in your Amazon tab. It took ' +
          eta.formatDuration(scrape.lastHeartbeatAt - scrape.startedAt) + '.',
      );
      break;
    case ScrapeState.ABORTED:
      activateIdle();
      setStatus('idle', `Stopped: ${scrape.label}`);
      break;
    case ScrapeState.FAILED:
      activateIdle();
      setStatus(
        'error',
        `Report failed: ${scrape.label}`,
        scrape.error
          ? `${capitalise(scrape.error)}. Reload your Amazon tab and try again.`
          : 'Reload your Amazon tab and try again.',
      );
      break;
  }
}

function formatStatistics(stats: Record<string, number>): string {
  const n = (k: string) => stats[k] ?? 0;
  const parts = [
    `${n('COMPLETED_COUNT')} done`,
    `${n('RUNNING_COUNT')} in progress`,
    `${n('QUEUED_COUNT')} queued`,
  ];
  if (n('CACHE_HIT_COUNT')) {
    parts.push(`${n('CACHE_HIT_COUNT')} from cache`);
  }
  const errors = n('ERROR_COUNT') + n('LIST_PAGE_FAILURE_COUNT');
  if (errors) {
    parts.push(`${errors} ${errors == 1 ? 'error' : 'errors'}`);
  }
  return parts.join(', ');
}

let background_port: chrome.runtime.Port|null = null;
function connectToBackground() {
  console.log('connectToBackground');

  // @ts-expect-error: tsc objects to null first parameter for connect();
  background_port = chrome.runtime.connect(null, { name: 'boxtrail_control' });

  background_port.onDisconnect.addListener(() => {
    console.warn('control.ts background_port disconnected');
  });

  background_port.onMessage.addListener( (msg: BackgroundMessage) => {
    switch(msg.action) {
      case 'statistics_update':
        console.info('control got statistics update');
        if (msg.statistics) {
          $('#boxtrail_statistics').text(formatStatistics(msg.statistics));
          updateProgress(msg.statistics);
        }
        if (timing && msg.finish_at !== undefined) {
          timing.finishAt = msg.finish_at;
          updateTiming();
        }
        break;
      case 'scrape_state':
        if (msg.scrape) {
          console.info('control got scrape_state message:', msg.scrape.state);
          handleScrapeState(msg.scrape);
        }
        break;
      case 'scrape_refused':
        {
          const activeLabel = msg.active_label || 'another report';
          console.info('control got scrape_refused message:', activeLabel);
          activateScrapingUI(activeLabel);
          setStatus(
            'running',
            `Already building: ${activeLabel}`,
            'Stop it to start a different report.',
          );
        }
        break;
      default:
        console.warn('unknown action: ' + msg.action);
    }
  });
}

function startPeriodsLoop(): void {
  let oldPeriods: number[] = [];

  async function checkPeriods(): Promise<void> {
    const newPeriods: number[] = await periods.getPeriods(true);

    if (!util.arrayEquals(newPeriods, oldPeriods)) {
      const months = newPeriods.filter(p => (p <= 12));
      const years = newPeriods.filter(p => (p >= 2000));
      oldPeriods = newPeriods;
      knownYears = years;
      updateFullPullButton();
      showPeriodButtons(months, years);
    }
  }

  checkPeriods();
  setInterval(checkPeriods, 1000);
}

function postToBackground(action: string): void {
  if (background_port) {
    console.log(action, 'clicked');
    background_port.postMessage({action});
  } else {
    console.warn(action, 'clicked, but I have no background port');
  }
}

function registerActionButtons() {
  try {
    $('#boxtrail_clear_cache').on('click', () => {
      postToBackground('clear_cache');
      setStatus('idle', 'Cache cleared', 'The next report will fetch everything again.');
    });

    $('#boxtrail_force_logout').on('click', () => {
      postToBackground('force_logout');
      setStatus('idle', 'Signing out of Amazon', 'Check your Amazon tab.');
    });

    $('#boxtrail_full_pull_start').on('click', () => void handleFullPullClick());

    $('#boxtrail_stop').on('click', () => {
      console.log('stop clicked');
      handleStopClick();
    });

    $('#boxtrail_hide_controls').on('click', () => {
      console.log('closing popup');
      window.close();
    });
  } catch(ex) {
    console.warn('registerActionButtons caught: ' + ex);
  }
}

function registerTableTypeHint(): void {
  async function update(): Promise<void> {
    const checked = document.querySelector<HTMLInputElement>(
      '.boxtrail_table_type:checked');
    const tableType = checked?.id.replace('boxtrail_show_', '') ??
      await settings.getString('boxtrail_table_type');
    const hint = TABLE_TYPE_HINTS[tableType];
    const elem = document.getElementById('boxtrail_table_type_hint');
    if (!elem) {
      return;
    }
    elem.replaceChildren();
    if (hint) {
      const example = document.createElement('span');
      example.className = 'boxtrail_hint_example';
      example.textContent = 'Example: ' + hint.example;
      elem.append(hint.summary, example);
    }
  }
  $('.boxtrail_table_type').on('change', () => void update());
  void update();
}

function makePeriodButton(
  cls: string,
  value: number,
  text: string,
  ariaLabel: string,
  handler: (evt: JQuery.TriggeredEvent<HTMLElement, undefined, HTMLElement, HTMLElement>) => void,
): JQuery<HTMLElement> {
  return $('<button type="button"></button>')
    .addClass(cls)
    .attr('value', String(value))
    .attr('aria-label', ariaLabel)
    .text(text)
    .prop('disabled', scraping)
    .on('click', handler);
}

function showPeriodButtons(month_counts: number[], years: number[]): void {
  console.log('show period buttons', month_counts, years);
  const list = $('#boxtrail_year_list').empty();
  maybeShowMissingYearsMessage(years.length > 0);

  if (month_counts.length) {
    list.append($('<div class="boxtrail_period_group_label">Recent</div>'));
    [...month_counts].sort((a, b) => a - b).forEach(m => {
      const text = m == 1 ? '1 month' : `${m} months`;
      list.append(makePeriodButton(
        'boxtrail_months_button', m, text, `Last ${text}`, handleMonthsClick));
    });
  }

  if (years.length) {
    list.append($('<div class="boxtrail_period_group_label">By year</div>'));
    [...years].sort((a, b) => b - a).forEach(year => {
      list.append(makePeriodButton(
        'boxtrail_year_button', year, String(year), `Year ${year}`, handleYearClick));
    });
  }
}

function maybeShowMissingYearsMessage(gotSomeYears: boolean) {
  const elem = document.getElementById('boxtrail_year_missing_message')!;
  elem.innerHTML = '';
  if (gotSomeYears) {
    return;
  }
  const text = document.createElement('p');
  text.textContent =
    'No order years found yet. Open your orders page on your Amazon site, ' +
    'make sure you are signed in, and give it a few seconds.';
  elem.appendChild(text);
}

async function handleYearClick(evt: JQuery.TriggeredEvent<HTMLElement, undefined, HTMLElement, HTMLElement>) {
  const button = evt.currentTarget as HTMLButtonElement;
  const year: number = parseInt(button.value);
  const years: number[] = [year];
  activateScrapingUI(String(year), 'starting');
  const tableType = await settings.getString('boxtrail_table_type');
  if (background_port) {
    console.log('sending scrape_years', year, 'message');
    try {
      background_port.postMessage({
        action: 'scrape_years',
        years: years,
        table_type: tableType,
        client: 'Boxtrail UI',
      });
    } catch (ex) {
      console.log(ex);
    }
  } else {
    console.warn('background_port not set');
  }
}

// The "Delay between page loads" option: see throttle.ts.
async function registerDelaySelect(): Promise<void> {
  const select = document.getElementById(
    throttle.SETTING_KEY) as HTMLSelectElement | null;
  if (!select) {
    return;
  }
  select.value = await throttle.delayChoice();
  select.addEventListener('change', () => {
    if (throttle.isDelayChoice(select.value)) {
      void settings.storeString(throttle.SETTING_KEY, select.value);
    }
  });
}

// The export of every year: see throttle.ts for how it's paced.
async function handleFullPullClick() {
  if (scraping || knownYears.length == 0) {
    return;
  }
  const years = [...knownYears].sort((a, b) => a - b);
  activateScrapingUI('Full history', 'starting');
  const tableType = await settings.getString('boxtrail_table_type');
  if (background_port) {
    console.log('sending full history scrape_years', years, 'message');
    try {
      background_port.postMessage({
        action: 'scrape_years',
        years: years,
        table_type: tableType,
        full_pull: true,
        client: 'Boxtrail UI',
      });
    } catch (ex) {
      console.log(ex);
    }
  } else {
    console.warn('background_port not set');
  }
}

function setVersion() {
  const elem = document.getElementById('boxtrail_version');
  if (!elem) {
    return;
  }

  const text = git_hash.text();
  elem.textContent = text;
}

async function handleMonthsClick(evt: JQuery.TriggeredEvent<HTMLElement, undefined, HTMLElement, HTMLElement>) {
  const button = evt.currentTarget as HTMLButtonElement;
  const month_count = Number(button.value);
  const end_date = new Date();
  const start_date = util.subtract_months(end_date, month_count);
  activateScrapingUI(
    month_count == 1 ? 'last month' : `last ${month_count} months`,
    'starting',
  );
  const tableType = await settings.getString('boxtrail_table_type');
  if (background_port) {
    console.log('sending scrape_range', start_date, end_date, 'message');
    background_port.postMessage({
      action: 'scrape_range',
      start_date: start_date,
      end_date: end_date,
      table_type: tableType,
      client: 'Boxtrail UI',
    });
  } else {
    console.warn('background_port not set');
  }
}

function handleStopClick() {
  if (background_port) {
    background_port.postMessage({action: 'abort'});
  }
  activateIdle();
  setStatus('idle', 'Stopped');
}

async function init() {
  settings.startMonitoringSettingsStorage();
  settings.initialiseUi();
  await settings.registerTableTypeRadioButtons();
  await registerDelaySelect();
  console.log('init');
  setVersion();
  activateIdle();
  connectToBackground();
  registerActionButtons();
  registerTableTypeHint();
  showNormalPage();
  startPeriodsLoop();
}

$(document).ready( () => void init() );
