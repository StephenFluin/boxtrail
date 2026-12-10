/* Copyright(c) 2024 Philip Mulcahy. */

import * as modal from './modal';
import * as request_log from './request_log';

const HINT =
  'Boxtrail is opening your Amazon order pages in the background to ' +
  'collect the details. This page is paused until your table is ready; ' +
  'keep the tab open.';

const FULL_PULL_HINT =
  'Boxtrail is working through your whole Amazon order history, loading ' +
  'about one page every 10 seconds so Amazon sees no more traffic than a ' +
  'person browsing. This can take hours. Keep this tab open, ideally in ' +
  'its own window, and your computer awake. The CSV downloads by itself ' +
  'when it finishes. If you stop, the pages fetched so far are kept, so ' +
  'starting again carries on from there.';

export function addBanner(statusText?: string, fullPull = false): void {
  removeBanner();
  const parent = modal.statusSlot();
  console.log('Adding progress banner');
  const a = document.createElement('div');
  a.setAttribute('class', 'boxtrail_banner');
  a.setAttribute('role', 'status');
  a.innerHTML = `
<h2></h2>
<p class="boxtrail_banner_hint"></p>
<p class="boxtrail_banner_status"></p>
<p class="boxtrail_banner_timing"></p>
<div class="boxtrail_banner_progress"></div>
<div class="boxtrail_banner_breakdown"></div>
  `;

  a.querySelector('h2')!.textContent = fullPull
    ? 'Exporting your full order history'
    : 'Building your order report';
  a.querySelector('.boxtrail_banner_hint')!.textContent =
    fullPull ? FULL_PULL_HINT : HINT;

  parent.insertBefore(a, parent.firstChild);
  if (statusText) {
    updateBannerStatus(statusText);
  }
}

// Where the progress bar goes: under the status line, above the breakdown.
export function progressSlot(): HTMLElement {
  return document.body.querySelector('.boxtrail_banner_progress') ??
    modal.statusSlot();
}

export function updateBannerStatus(statusText: string): void {
  const statusElem = document.body.querySelector('.boxtrail_banner_status');
  if (statusElem !== null) {
    statusElem.textContent = statusText;
  }
}

// Time elapsed and, once it can be estimated, time left and finish time.
export function updateTiming(text: string): void {
  const elem = document.body.querySelector('.boxtrail_banner_timing');
  if (elem !== null && elem.textContent !== text) {
    elem.textContent = text;
  }
}

// Shows where the report's requests are going, one row per kind of page.
export function updateBreakdown(rows: request_log.Row[]): void {
  const elem = document.body.querySelector('.boxtrail_banner_breakdown');
  if (elem === null) {
    return;
  }
  elem.replaceChildren();
  if (rows.length === 0) {
    return;
  }

  const fmt = (n: number) => n.toLocaleString();
  const table = document.createElement('table');
  const head = table.createTHead().insertRow();
  for (const text of ['Pages', 'Done', 'From Amazon', 'From cache']) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = text;
    head.appendChild(th);
  }

  const body = table.createTBody();
  for (const row of rows) {
    const c = row.counts;
    const tr = body.insertRow();
    const name = document.createElement('th');
    name.scope = 'row';
    name.textContent = row.label;
    tr.appendChild(name);
    tr.insertCell().textContent = `${fmt(request_log.done(c))} of ${fmt(c.requested)}`;
    tr.insertCell().textContent =
      fmt(c.fetched) + (c.failed ? ` (${fmt(c.failed)} failed)` : '');
    // Duplicates answered by an identical request in flight never reach
    // Amazon, so they count with the cache.
    tr.insertCell().textContent = fmt(c.cached + c.shared);
  }

  const note = document.createElement('p');
  note.className = 'boxtrail_banner_breakdown_note';
  note.textContent =
    'Each order needs its own detail page, and usually a payment page and ' +
    'a tracking page per package, so a year of orders can mean several ' +
    'hundred pages. Pages from the cache are instant. Next time, only ' +
    'orders from the last 60 days and this year\'s order list are ' +
    'fetched again.';

  elem.append(table, note);
}

// Ends the banner's run: shows the final message and a button that closes
// the modal, since nothing else will.
export function finishBanner(statusText: string): void {
  updateBannerStatus(statusText);
  const elem = document.body.querySelector('.boxtrail_banner');
  if (elem === null || elem.querySelector('.boxtrail_banner_close')) {
    return;
  }
  const hint = elem.querySelector('.boxtrail_banner_hint');
  hint?.remove();
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'boxtrail_default_button boxtrail_banner_close';
  close.textContent = 'Close';
  close.addEventListener('click', removeBanner);
  elem.appendChild(close);
  close.focus();
}

// Removes the banner and its progress bar, and closes the modal unless
// worker iframes are still running in it.
export function removeBanner(): void {
  document.body.querySelectorAll('.boxtrail_banner, .boxtrail_progress_bar')
    .forEach(elem => elem.remove());
  modal.removeIfEmpty();
}
