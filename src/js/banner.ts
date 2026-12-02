/* Copyright(c) 2024 Philip Mulcahy. */

export function addBanner(statusText?: string): void {
  removeBanner();
  const parent = document.body;
  console.log('Adding azad_banner');
  const a = document.createElement('div');
  a.setAttribute('class', 'azad_banner');
  a.setAttribute('role', 'status');
  a.innerHTML = `
<h2>Building your order report</h2>
<p class="azad_banner_status"></p>
<p class="azad_banner_hint">
  Your table will appear on this tab when it's ready. Keep this tab open;
  you can follow progress here or in the extension's popup.
</p>
  `;

  parent.insertBefore(
    a,
    parent.firstChild
  );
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

export function removeBanner(): void {
  const parent = document.body;
  const elem = parent.querySelector('[class="azad_banner"]');
  if ( elem !== null ) {
      console.log('removing existing azad_banner');
      elem.parentNode!.removeChild(elem);
  }
}
