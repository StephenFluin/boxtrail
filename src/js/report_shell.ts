/*
 * The page a finished report is shown on. The report is built inside the
 * Amazon tab (that's where the signed-in session is), so without this it
 * looked like an Amazon page with a table dropped in. The shell replaces
 * the page with Boxtrail's own header, so it's clear whose page it is,
 * and gives a way back to Amazon.
 */

const SHELL_ID = 'boxtrail_report';
const REPORT_MODE_CLASS = 'boxtrail_report_mode';  // on <html>

const TABLE_TYPE_TITLES: Record<string, string> = {
  orders: 'Orders',
  items: 'Items',
  shipments: 'Shipments',
  transactions: 'Transactions',
};

// Boxtrail's icon: a table with an orange header row.
const ICON_SVG = `
<svg viewBox="31 32 66 58" width="22" height="20" aria-hidden="true">
  <rect x="31" y="32" width="66" height="15" rx="4" fill="#f29a1f"/>
  <rect x="31" y="51" width="66" height="2" rx="1" fill="#8fa8f5"/>
  <rect x="31" y="56" width="66" height="2" rx="1" fill="#8fa8f5"/>
  <rect x="31" y="65" width="18" height="9" rx="3" fill="#fff" fill-opacity="0.55"/>
  <rect x="54" y="65" width="43" height="9" rx="3" fill="#fff"/>
  <rect x="31" y="81" width="18" height="9" rx="3" fill="#fff" fill-opacity="0.55"/>
  <rect x="54" y="81" width="31" height="9" rx="3" fill="#fff"/>
</svg>`;

// The period of the report being built, e.g. "2025" or "2026-11-03 to
// 2026-12-03". Set when a scrape starts, read when the table is shown.
let periodLabel = '';
let originalTitle: string | null = null;

export function setPeriod(label: string): void {
  periodLabel = label;
}

export function period(): string {
  return periodLabel;
}

export function tableTypeTitle(tableType: string): string {
  return TABLE_TYPE_TITLES[tableType] ?? tableType;
}

// A file name for downloads, e.g. boxtrail-items-2025.csv.
export function fileStem(tableType: string): string {
  const parts = ['boxtrail', tableType, periodLabel]
    .filter(p => p)
    .join('-');
  return parts.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+$/, '');
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K, className: string, text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) {
    e.textContent = text;
  }
  return e;
}

// Shows the shell, titled for this report, and returns the element the
// table goes in. Safe to call again for the same or another report.
export function show(tableType: string): HTMLElement {
  if (originalTitle === null) {
    originalTitle = document.title;
  }

  const title = tableTypeTitle(tableType);
  document.title = `${title}${periodLabel ? ' · ' + periodLabel : ''}` +
    ' · Boxtrail';
  document.documentElement.classList.add(REPORT_MODE_CLASS);

  document.getElementById(SHELL_ID)?.remove();

  const shell = element('div', '');
  shell.id = SHELL_ID;

  const header = element('header', 'boxtrail_report_header');
  const brand = element('div', 'boxtrail_report_brand');
  const icon = element('span', 'boxtrail_report_icon');
  icon.innerHTML = ICON_SVG;
  brand.append(icon, element('span', 'boxtrail_report_name', 'Boxtrail'));

  const back = element('a', 'boxtrail_report_back', 'Back to Amazon');
  back.href = location.href;
  back.title = 'Leave the report and reload this Amazon page';

  header.append(brand, back);

  const intro = element('div', 'boxtrail_report_intro');
  const h1 = element('h1', 'boxtrail_report_title', title);
  const meta = element('p', 'boxtrail_report_meta');
  meta.id = 'boxtrail_report_meta';
  const host = location.hostname.replace(/^www\./, '');
  meta.textContent = [
    periodLabel,
    `from your ${host} orders`,
  ].filter(p => p).join(' · ');
  intro.append(h1, meta);

  const toolbarSlot = element('div', 'boxtrail_report_toolbar_slot');
  const body = element('main', 'boxtrail_report_body');

  shell.append(header, intro, toolbarSlot, body);
  document.body.appendChild(shell);
  return body;
}

// Where the report's buttons go, if the shell is showing.
export function toolbarSlot(): HTMLElement | null {
  return document.querySelector(`#${SHELL_ID} .boxtrail_report_toolbar_slot`);
}

// Adds e.g. "43 rows" to the line under the title.
export function setRowCount(count: number, noun: string): void {
  const meta = document.getElementById('boxtrail_report_meta');
  if (!meta) {
    return;
  }
  const base = meta.dataset.base ?? meta.textContent ?? '';
  meta.dataset.base = base;
  const n = `${count.toLocaleString()} ${noun}`;
  meta.textContent = base ? `${n} · ${base}` : n;
}
