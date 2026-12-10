// @vitest-environment jsdom

/* Smoke test of the report table against the real jQuery and DataTables. */

import type { ColSpec } from '../../js/colspec';

function buildTable(rowCount: number): void {
  const rows = Array.from({ length: rowCount }, (_, i) =>
    `<tr><td>order-${String(i + 1).padStart(3, '0')}</td><td>${i + 1}.50</td></tr>`,
  ).join('');

  document.body.innerHTML = `
    <table id="boxtrail_order_table">
      <thead><tr><th>id</th><th>total</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><td></td><td></td></tr></tfoot>
    </table>`;
}

describe('datatable_wrap', () => {
  test('paginates, filters, totals and exports the report table', async () => {
    buildTable(30);
    const wrap = await import('../../js/datatable_wrap');

    const cols = [
      { field_name: 'id', is_numeric: false },
      { field_name: 'total', is_numeric: true },
    ] as unknown as ColSpec[];

    wrap.init(Promise.resolve(cols));
    await new Promise(resolve => setTimeout(resolve, 0));

    const table = document.getElementById('boxtrail_order_table') as HTMLTableElement;

    // 25 of the 30 rows on the first page.
    expect(table.tBodies[0].rows.length).toBe(25);

    // Our layout wrappers, with the filter box and page-size menu in the top one.
    const top = document.querySelector('.boxtrail_dt_top');
    expect(top).not.toBeNull();
    expect(top!.querySelector('input')?.getAttribute('placeholder')).toBe('Filter rows');
    const sizes = [...top!.querySelectorAll('select option')].map(o => o.textContent);
    expect(sizes).toEqual(['10', '25', '50', '100', 'All']);
    expect(document.querySelector('.boxtrail_dt_bottom')?.textContent).toContain('1–25 of 30 rows');

    // Column total over all rows (sum of 1.50..30.50 = 480), and this page's.
    const footer = table.tFoot!.rows[0].cells[1];
    expect(footer.querySelector('.boxtrail_total')?.textContent).toBe('480.00');
    expect(footer.querySelector('.boxtrail_page_total')?.textContent).toContain('on this page');

    // The export holds every row, not only the visible page.
    const exported = wrap.exportTable();
    expect(exported?.tBodies[0].rows.length).toBe(30);
    expect(exported?.tHead?.rows[0].cells.length).toBe(2);

    // Filtering narrows the page and the export.
    const filter = top!.querySelector('input') as HTMLInputElement;
    filter.value = 'order-01';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    filter.dispatchEvent(new Event('keyup', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 600));
    expect(wrap.exportTable()?.tBodies[0].rows.length).toBe(10);

    wrap.invalidate();
    wrap.destroy();
    expect(document.querySelector('.boxtrail_dt_top')).toBeNull();
  });
});
