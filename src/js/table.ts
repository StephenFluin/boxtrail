/* Copyright(c) 2016-2024 Philip Mulcahy. */

import $ from 'jquery';
import * as boxtrail_entity from './entity';
import * as boxtrail_order from './order';
import * as banner from './banner';
import * as order_util from './order_util';
import * as colspec from './colspec';
import * as csv from './csv';
import * as datatable_wrap from './datatable_wrap';
import * as diagnostic_download from './diagnostic_download';
import * as report_shell from './report_shell';
import * as notice from './notice';
import * as progress_bar from './progress_bar';
import * as request_scheduler from './request_scheduler';
import * as settings from './settings';
import * as stats from './statistics';
import * as table_config from './table_config';
import * as util from './util';


'use strict';

// TODO remove references to settings module from this file,
// and instead build a TableSettings class that can be passed around.
// e.g. less spooky action at a distance.

const order_map: Record<string, boxtrail_order.IOrder> = {};
let progress_indicator: progress_bar.IProgressIndicator|null = null;
const LEADING_CURRENCY_REGEX = new RegExp(`^${util.currencyRegex().source} *`);

// Normalize cell values for display:
// - zero currency strings (e.g. "$0.00", "€0,00") -> 0
// - '' (and falsy values loosely equal to '', such as 0) -> ''
// - null / undefined / NaN -> 0
export function normalizeCellValue(x: boxtrail_entity.Value): boxtrail_entity.Value {
  if (!x) {
    return x == '' ? '' : 0;
  }
  if (typeof x === 'string') {
    const stripped = x.replace(LEADING_CURRENCY_REGEX, '').replace(/,/, '.');
    if (parseFloat(stripped) === 0) {
      return 0;
    }
  }
  return x;
}

function appendCell(
  tr: HTMLTableRowElement,
  entity: boxtrail_entity.IEntity,
  col_spec: colspec.ColSpec,
  shouldRender: () => boolean = () => true,
): Promise<void> {
  const td = document.createElement('td');
  td.textContent = 'pending';
  tr.appendChild(td);

  const value_written_promise = col_spec.render_func ?
    (col_spec?.render_func(entity, td) ?? Promise.resolve()) as Promise<void> :
    (
      async function(): Promise<void> {
        const field_name: string | undefined = col_spec.value_promise_func_name;

        if (typeof(field_name) == 'undefined') {
          const msg = 'empty field name not expected';
          console.error(msg);
          throw(msg);
        }

        const field: boxtrail_entity.Field = boxtrail_entity.field_from_entity(
          entity,
          <string>field_name);

        const value_promise: Promise<boxtrail_entity.Value> = (
          typeof(field) === 'function'
        ) ?
          field.bind(entity)() :
          Promise.resolve(field);

        const dirtyValue = await value_promise;
        if (!shouldRender()) {
          return;
        }
        const value = normalizeCellValue(dirtyValue);
        td.innerText = value?.toString() ?? '';
        datatable_wrap.invalidate();
        return;
      }
    )() as Promise<void>;

  td.setAttribute(
    'class', td.getAttribute('class') + ' ' +
    'boxtrail_col_' + col_spec.field_name + ' ' +
    'boxtrail_numeric_' + (col_spec.is_numeric ? 'yes' : 'no' ) + ' ');

  if (col_spec.help) {
    td.setAttribute(
      'class',
      td.getAttribute('class') + ' boxtrail_elem_has_help');
    td.setAttribute('title', col_spec.help);
  }

  if (col_spec.hide_in_browser) {
    td.setAttribute( 'class', td.getAttribute('class') + ' boxtrail_hidden');
  }

  return value_written_promise;
}

function appendEntityRow(
  table: HTMLElement,
  entity: boxtrail_entity.IEntity,
  cols: Promise<colspec.ColSpec[]>,
  shouldRender: () => boolean = () => true,
): Promise<Promise<null|void>[]> {
  const tr = document.createElement('tr');
  table.appendChild(tr);

  return cols.then( cols =>
    cols.map( col_spec => appendCell(tr, entity, col_spec, shouldRender) )
  );
}



async function addItemTable(
  doc: HTMLDocument,
  orders: boxtrail_order.IOrder[],
  cols: Promise<colspec.ColSpec[]>,
  shouldRender: () => boolean = () => true,
): Promise<HTMLTableElement | undefined> {
  const items = await order_util.enriched_items_from_orders(orders);
  if (!shouldRender()) {
    return undefined;
  }
  return addTable(doc, items, cols, shouldRender);
}

async function addShipmentsTable(
  doc: HTMLDocument,
  orders: boxtrail_order.IOrder[],
  cols: Promise<colspec.ColSpec[]>,
  shouldRender: () => boolean = () => true,
): Promise<HTMLTableElement | undefined> {
  const shipments = await order_util.enriched_shipments_from_orders(orders);
  if (!shouldRender()) {
    return undefined;
  }
  return addTable(doc, shipments, cols, shouldRender);
}



async function addTable(
    doc: HTMLDocument,
    entities: boxtrail_entity.IEntity[],
    cols: Promise<colspec.ColSpec[]>,
    shouldRender: () => boolean = () => true,
): Promise<HTMLTableElement | undefined> {
  if (!shouldRender()) {
    return undefined;
  }

  const addHeader = function(
    row: HTMLElement,
    value: string,
    help: string,
    hidden: boolean,
    numeric: boolean = false,
  ) {
    const th = row.ownerDocument!.createElement('th');
    th.setAttribute(
      'class', 'boxtrail_thClass boxtrail_numeric_' + (numeric ? 'yes' : 'no'));

    if (hidden) {
      th.setAttribute('class', th.getAttribute('class') + ' boxtrail_hidden');
    }

    row.appendChild(th);
    th.textContent = value;

    if( help ) {
      th.setAttribute(
        'class', th.getAttribute('class') + ' boxtrail_th_has_help ');
        th.setAttribute('title', help);
    }

    return th;
  };

  // remove any old table
  let table: HTMLTableElement = <HTMLTableElement>doc.querySelector(
    '[id="boxtrail_order_table"]'
  );

  if ( table !== null ) {
    console.log('removing old table');
    table.parentNode!.removeChild(table);
    console.log('removed old table');
  }

  console.log('adding table');
  table = <HTMLTableElement>doc.createElement('table');
  const container =
    doc.querySelector('#boxtrail_report .boxtrail_report_body') ?? doc.body;
  const card = doc.createElement('div');
  card.className = 'boxtrail_table_card';
  card.appendChild(table);
  container.appendChild(card);
  console.log('added table');
  table.setAttribute('id', 'boxtrail_order_table');

  table.setAttribute(
  'class', 'boxtrail_table stripe compact hover order-column');

  const thead = doc.createElement('thead');
  thead.setAttribute('id', 'boxtrail_order_table_head');
  table.appendChild(thead);

  const hr = doc.createElement('tr');
  hr.setAttribute('id', 'boxtrail_order_table_hr');
  thead.appendChild(hr);

  const tfoot = doc.createElement('tfoot');
  tfoot.setAttribute('id', 'boxtrail_order_table_foot');
  table.appendChild(tfoot);

  const fr = doc.createElement('tr');
  fr.setAttribute('id', 'boxtrail_order_table_fr');
  tfoot.appendChild(fr);

  const actual_cols = await cols;
  if (!shouldRender()) {
    if (table.parentNode) {
      table.parentNode.removeChild(table);
    }
    return undefined;
  }
  actual_cols.forEach( (col_spec, index) => {
    const hidden: boolean = col_spec.hide_in_browser ? true: false;
    addHeader(
      hr, col_spec.field_name, col_spec?.help ?? '', hidden,
      col_spec.is_numeric);
    // The footer holds column totals (filled in by datatable_wrap), so only
    // the first cell gets a label.
    addHeader(
      fr, index === 0 ? 'Total' : '', '', hidden, col_spec.is_numeric);
  });

  const tbody = doc.createElement('tbody');
  table.appendChild(tbody);

  // Record all the promises: we're going to need to wait on all of them
  // to resolve before we can hand over the table to our callers.
  const row_done_promises = entities.map( entity => {
    return appendEntityRow(tbody, entity, cols, shouldRender);
  });

  const row_promises = await Promise.all(row_done_promises);
  const value_done_promises: Promise<null|void>[] = [];

  row_promises.forEach(
    cell_done_promises => value_done_promises.push(
      ...cell_done_promises
    )
  );

  console.log(
    'value_done_promises.length',
    value_done_promises.length
  );

  return Promise.allSettled(value_done_promises).then( settled => {
    const rejected_count = settled.filter(row => row.status == 'rejected')
    .length;
    if (rejected_count) {
      console.warn(
        'table.addTable(...) encountered ',
        rejected_count,
        'rejected value promises.');
    }
    return table;
  });
}

export function prepareForScrape(
  statusText: string,
  showProgressBar: boolean,
  fullPull = false,
): void {
  // Leave the Amazon page in place: the modal greys it out until the table
  // replaces it.
  banner.addBanner(statusText, fullPull);
  if (showProgressBar) {
    addProgressBar();
  } else {
    progress_indicator = null;
  }
}

async function reallyDisplay(
  entities: boxtrail_entity.IEntity[],
  tableType: string,
  shouldRender: () => boolean = () => true,
  autoExport = false,
): Promise<HTMLTableElement | undefined> {
  if (!shouldRender()) {
    console.log(`amazon_order_history_table.reallyDisplay skipping stale render for ${tableType}`);
    return undefined;
  }

  console.log(`amazon_order_history_table.reallyDisplay starting for ${tableType}`);

  if (tableType !== 'transactions') {
    for (const entry in order_map) {
      delete order_map[entry];
    }
  }

  util.clearBody();
  report_shell.show(tableType);
  banner.addBanner(`Rendering ${tableType}...`);

  if (tableType !== 'transactions') {
    addProgressBar();
    const orders = entities as boxtrail_order.IOrder[];
    orders.forEach( order => {
      order.id().then(
        id => { order_map[id] = order; },
        err => {
          const errs = util.stringifyError(err);
          const msg = `reallyDisplay caught ${errs} while reading id`;
          console.debug(msg);
        },
      );
    });
  }

  const cols = table_config.getCols(tableType);

  let table_promise: Promise<HTMLTableElement | undefined>;
  if (tableType === 'items') {
    table_promise = addItemTable(document, entities as boxtrail_order.IOrder[], cols, shouldRender);
  } else if (tableType === 'shipments') {
    table_promise = addShipmentsTable(document, entities as boxtrail_order.IOrder[], cols, shouldRender);
  } else {
    table_promise = addTable(document, entities, cols, shouldRender);
  }

  // Wait for table to be there before doing more html stuff.
  const table = await table_promise;

  if (!table || !shouldRender()) {
    console.log(`amazon_order_history_table.reallyDisplay dropping stale table for ${tableType}`);
    return undefined;
  }

  banner.removeBanner();
  report_shell.setRowCount(
    table.tBodies[0]?.rows.length ?? entities.length, tableType);

  $( () => {
    if (!shouldRender()) {
      return;
    }
    datatable_wrap.destroy();
    addCsvButton(tableType);
    datatable_wrap.init(cols);

    if (autoExport) {
      // Nobody may be watching after hours of fetching: save the result now.
      downloadCsv(tableType).then(
        () => notice.showNotificationBar(
          'Full history export finished. The CSV is in your downloads.',
          document,
        ),
        ex => console.warn('automatic CSV download failed', ex),
      );
    }
  });

  console.log('reallyDisplay returning');
  return table;
}



function addProgressBar(): void {
  lastSeenProgressRatio = -1.0;
  progress_indicator = progress_bar.addProgressBar(banner.progressSlot());
}

// The CSV holds every row the table would show with its current filter and
// sort, not just the visible page.
async function downloadCsv(tableType: string): Promise<void> {
  const table = datatable_wrap.exportTable() ??
    document.getElementById('boxtrail_order_table') as HTMLTableElement | null;

  if (!table) {
    return;
  }

  const show_totals: boolean = await settings.getBoolean(
    'show_totals_in_csv'
  );

  await csv.download(table, show_totals, report_shell.fileStem(tableType));
}

function addCsvButton(tableType: string): void {
  util.addButton(
    'Download CSV',
    () => downloadCsv(tableType),
    'boxtrail_table_button'
  );
}

export async function display(
  entities_promise: Promise<boxtrail_entity.IEntity[]>,
  tableType: string,
  shouldRender: () => boolean = () => true,
  // Download the CSV as soon as the table is ready (full history export).
  autoExport = false,
): Promise<HTMLTableElement | undefined> {
  const entities = await entities_promise;

  if (!shouldRender()) {
    console.log(`amazon_order_history_table.display dropping stale render for ${tableType}`);
    return undefined;
  }

  console.log(`amazon_order_history_table.display starting for ${tableType}`);
  return reallyDisplay(entities, tableType, shouldRender, autoExport);
}

export function dumpOrderDiagnostics(
  order_id: string,
  getScheduler: () => request_scheduler.IRequestScheduler,
) {
  console.log('dumpOrderDiagnostics: ' + order_id);
  const order = order_map[order_id];

  if (!order) {
    window.alert(
      `This is a message from Boxtrail, not Amazon.\nOrder data not (yet) available.\nTo build an order dump file I need to have loaded the order on one of the order-focussed output tables:\n1. In the popup, choose the Orders, Items or Shipments report\n2. Build the report for the year that has your chosen order (${order_id}) in it\n3. Retry the dump file generation for ${order_id} on the resulting table.`
    );

    return;
  }

  const utc_today = new Date().toISOString().substr(0,10);
  const file_name = order_id + '_' + utc_today + '.json';

  boxtrail_order.assembleDiagnostics(order, getScheduler).then(
    async diagnostics => {
      try {
        const previous = await stats.Counters.load();
        const updated = previous.add(stats.Counters.stats);
        diagnostics['strategy_stats_last'] = JSON.parse(stats.Counters.stats.serialize());
        diagnostics['strategy_stats_all'] = JSON.parse(updated.serialize());
      } catch (ex) {
        console.warn('Could not add statistics to diagnostics', ex);
      }
      return diagnostic_download.save_json_to_file(
        diagnostics,
        file_name
      );
    }
  ).then(
    () => {
      const msg = 'Debug file ' + file_name + ' saved.';
      console.log(msg);
      notice.showNotificationBar(msg, document);
    },
    err => {
      const msg = 'Failed to create debug file: ' + file_name +
        ' ' + err;
      console.warn(msg);
      notice.showNotificationBar(msg, document);
    }
  );
}

let lastSeenProgressRatio: number = -1.0;
export function updateProgressBar(statistics: stats.Statistics): void {
  if (progress_indicator) {
    const completed = statistics.get(stats.OStatsKey.COMPLETED_COUNT);
    const cache_hits = statistics.get(stats.OStatsKey.CACHE_HIT_COUNT);
    const queued = statistics.get(stats.OStatsKey.QUEUED_COUNT);
    const running = statistics.get(stats.OStatsKey.RUNNING_COUNT);

    if (completed!=null && queued!=null && running!=null) {
      const ratio: number = (completed + cache_hits) /
                            (completed + queued + running + cache_hits);

      if (ratio && ratio != lastSeenProgressRatio) {
        progress_indicator.update_progress(ratio);

        if (ratio == 1.0) {
          stats.Counters.logAndSave();
        }

        lastSeenProgressRatio = ratio;
      }
    }
  }
}


