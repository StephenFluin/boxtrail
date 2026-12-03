/* Copyright(c) 2024 Philip Mulcahy. */

import $ from 'jquery';
import 'datatables.net';
import * as colspec from './colspec';
import * as util from './util';

interface IDataTableInstance {
  rows: (selector?: unknown) => {
    invalidate: () => void;
    nodes: () => { toArray: () => HTMLTableRowElement[] };
  };
  draw: () => void;
  destroy: () => void;
}

let datatable: IDataTableInstance | null = null;

function formatTotal(n: number): string {
  return n.toLocaleString(undefined, {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
}

export function init(cols: Promise<colspec.ColSpec[]>) {
  const tableElement = $('#azad_order_table') as unknown as { DataTable: (config: unknown) => IDataTableInstance };

  datatable = tableElement.DataTable({
    'bPaginate': true,
    'pageLength': 25,
    'lengthMenu': [
      [10, 25, 50, 100, -1],
      [10, 25, 50, 100, 'All'] ],
    // Search and page size above the table, row count and paging below.
    'dom': '<"azad_dt_top"fl>t<"azad_dt_bottom"ip>',
    'language': {
      'search': '',
      'searchPlaceholder': 'Filter rows',
      'lengthMenu': 'Show _MENU_ rows',
      'info': '_START_–_END_ of _TOTAL_ rows',
      'infoEmpty': 'No rows',
      'infoFiltered': '(filtered from _MAX_)',
      'zeroRecords': 'No rows match that filter',
      'paginate': {
        'previous': 'Previous',
        'next': 'Next',
      },
    },
    'footerCallback': function(this: { api: () => unknown }) {
      const api = this.api() as { column: (idx: number, options?: unknown) => { data: () => (string | number)[], footer: () => unknown } };
      let col_index = 0;
      cols.then( cols => cols.forEach( col_spec => {
        const sum_col = function(col: { data: () => (string | number)[] }) {
          const data = col.data();
          if (data) {
            const sum = data
              .map( (v: string | number) => util.floatVal(v) )
              .reduce(
                (a: number, b: number) => a+b,
                0
              );
            return util.floatVal(sum);
          } else {
            return 0;
          }
        };
        if(col_spec.is_numeric) {
          col_spec.sum = sum_col(api.column(col_index));
          col_spec.pageSum = sum_col(
            api.column(col_index, {page: 'current'}));
            const footer = api.column(col_index).footer() as HTMLElement;
            const all = formatTotal(col_spec.sum);
            const page = formatTotal(col_spec.pageSum);
            footer.replaceChildren();
            const total = document.createElement('span');
            total.className = 'azad_total';
            total.textContent = all;
            footer.appendChild(total);
            if (page !== all) {
              const pageTotal = document.createElement('span');
              pageTotal.className = 'azad_page_total';
              pageTotal.textContent = `${page} on this page`;
              footer.appendChild(pageTotal);
            }
        }
        col_index += 1;
      }));
    }
  });
}

export function invalidate() {
  if(datatable) {
    datatable.rows().invalidate();
    datatable.draw();
  }
}

export function destroy() {
  if (datatable) {
    datatable.destroy();
  }
}

// A detached copy of the table holding every row that matches the current
// filter, in the current sort order (DataTables only keeps the visible page
// in the document). For CSV export. null if the table isn't initialised.
export function exportTable(): HTMLTableElement | null {
  const source = document.getElementById('azad_order_table') as
    HTMLTableElement | null;

  if (!datatable || !source) {
    return null;
  }

  const copy = source.cloneNode(false) as HTMLTableElement;

  if (source.tHead) {
    copy.appendChild(source.tHead.cloneNode(true));
  }

  const body = document.createElement('tbody');
  datatable.rows({search: 'applied', order: 'applied'}).nodes().toArray()
    .forEach(row => body.appendChild(row.cloneNode(true)));
  copy.appendChild(body);

  if (source.tFoot) {
    copy.appendChild(source.tFoot.cloneNode(true));
  }

  return copy;
}

