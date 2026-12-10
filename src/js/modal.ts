/*
 * Floating panel for Boxtrail's work on an Amazon page. It holds the
 * status banner, the progress bar and a scaled-down live view of the worker
 * iframes.
 *
 * It has two modes, chosen by whether the status slot has anything in it:
 * - Report (the user started a report): a centred modal over the greyed-out
 *   page.
 * - Background (work the user didn't ask for, e.g. finding order years when
 *   an Amazon page loads): a small card in the lower right that leaves the
 *   page alone.
 */

export const MODAL_ID = 'boxtrail_modal';
const BACKDROP_ID = 'boxtrail_modal_backdrop';
const STATUS_SLOT_CLASS = 'boxtrail_modal_status';
const WORKER_SLOT_CLASS = 'boxtrail_modal_workers';
const REPORT_CLASS = 'boxtrail_modal_report';

// Boxtrail's icon: a table with an orange header row.
const ICON_SVG = `
<svg viewBox="31 32 66 58" width="18" height="16" aria-hidden="true">
  <rect x="31" y="32" width="66" height="15" rx="4" fill="#f29a1f"/>
  <rect x="31" y="51" width="66" height="2" rx="1" fill="#8fa8f5"/>
  <rect x="31" y="56" width="66" height="2" rx="1" fill="#8fa8f5"/>
  <rect x="31" y="65" width="18" height="9" rx="3" fill="#fff" fill-opacity="0.55"/>
  <rect x="54" y="65" width="43" height="9" rx="3" fill="#fff"/>
  <rect x="31" y="81" width="18" height="9" rx="3" fill="#fff" fill-opacity="0.55"/>
  <rect x="54" y="81" width="31" height="9" rx="3" fill="#fff"/>
</svg>`;

function getOrCreate(): HTMLElement {
  const existing = document.getElementById(BACKDROP_ID);
  if (existing) {
    return existing;
  }

  const backdrop = document.createElement('div');
  backdrop.id = BACKDROP_ID;

  const modal = document.createElement('div');
  modal.id = MODAL_ID;
  modal.setAttribute('role', 'dialog');

  const header = document.createElement('div');
  header.className = 'boxtrail_modal_header';
  header.innerHTML = `
<span class="boxtrail_modal_icon">${ICON_SVG}</span>
<span><span class="boxtrail_modal_name">Boxtrail</span>
<span class="boxtrail_modal_activity">is reading your Amazon account</span></span>`;

  const status = document.createElement('div');
  status.className = STATUS_SLOT_CLASS;

  const workers = document.createElement('div');
  workers.className = WORKER_SLOT_CLASS;

  modal.append(header, status, workers);
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  // Switch modes as the banner comes and goes.
  new MutationObserver(() => updateMode(backdrop, modal, status))
    .observe(status, {childList: true});
  updateMode(backdrop, modal, status);

  return backdrop;
}

function updateMode(
  backdrop: HTMLElement, modal: HTMLElement, status: HTMLElement,
): void {
  const report = status.children.length > 0;
  backdrop.classList.toggle(REPORT_CLASS, report);
  document.documentElement.classList.toggle(REPORT_CLASS, report);
  modal.setAttribute('aria-modal', String(report));
  modal.setAttribute(
    'aria-label',
    report
      ? 'Boxtrail report progress'
      : 'Boxtrail is reading your Amazon account');
}

// Where the banner and progress bar go.
export function statusSlot(): HTMLElement {
  return getOrCreate().querySelector('.' + STATUS_SLOT_CLASS) as HTMLElement;
}

// Where the worker iframes' container goes.
export function workerSlot(): HTMLElement {
  return getOrCreate().querySelector('.' + WORKER_SLOT_CLASS) as HTMLElement;
}

export function isModalElement(elem: Element): boolean {
  return elem.id === BACKDROP_ID;
}

// Close the modal once nothing is left to show in it.
export function removeIfEmpty(): void {
  const backdrop = document.getElementById(BACKDROP_ID);
  if (!backdrop) {
    return;
  }

  const empty = Array.from(
    backdrop.querySelectorAll(`.${STATUS_SLOT_CLASS}, .${WORKER_SLOT_CLASS}`)
  ).every(slot => slot.children.length === 0);

  if (empty) {
    backdrop.remove();
    document.documentElement.classList.remove(REPORT_CLASS);
  }
}
