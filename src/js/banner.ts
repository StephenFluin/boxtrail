/* Copyright(c) 2024 Philip Mulcahy. */

import * as modal from './modal';

export function addBanner(statusText?: string): void {
  removeBanner();
  const parent = modal.statusSlot();
  console.log('Adding progress banner');
  const a = document.createElement('div');
  a.setAttribute('class', 'azad_banner');
  a.setAttribute('role', 'status');
  a.innerHTML = `
<h2>Building your order report</h2>
<p class="azad_banner_hint">
  Boxtrail is opening your Amazon order pages in the background to collect
  the details. This page is paused until your table is ready; keep the tab
  open.
</p>
<p class="azad_banner_status"></p>
  `;

  parent.insertBefore(a, parent.firstChild);
  if (statusText) {
    updateBannerStatus(statusText);
  }
}

export function updateBannerStatus(statusText: string): void {
  const statusElem = document.body.querySelector('.azad_banner_status');
  if (statusElem !== null) {
    statusElem.textContent = statusText;
  }
}

// Ends the banner's run: shows the final message and a button that closes
// the modal, since nothing else will.
export function finishBanner(statusText: string): void {
  updateBannerStatus(statusText);
  const elem = document.body.querySelector('.azad_banner');
  if (elem === null || elem.querySelector('.azad_banner_close')) {
    return;
  }
  const hint = elem.querySelector('.azad_banner_hint');
  hint?.remove();
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'azad_default_button azad_banner_close';
  close.textContent = 'Close';
  close.addEventListener('click', removeBanner);
  elem.appendChild(close);
  close.focus();
}

// Removes the banner and its progress bar, and closes the modal unless
// worker iframes are still running in it.
export function removeBanner(): void {
  document.body.querySelectorAll('.azad_banner, .azad_progress_bar')
    .forEach(elem => elem.remove());
  modal.removeIfEmpty();
}
