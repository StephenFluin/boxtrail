/* Copyright(c) 2017-2020 Philip Mulcahy. */
/* jshint strict: true, esversion: 6 */
/* jslint node:true */

'use strict';

import * as save_file from './save_file';
import * as util from './util';

function string_or_null(s: string | null | undefined) {
  if (s) {
    return s;
  }
  return '';
}

export async function download(
  table: HTMLTableElement,
  sums_for_spreadsheet: boolean,
  fileStem: string = 'boxtrail',
): Promise<void> {
  const csv_string = make_csv_string(table, sums_for_spreadsheet);
  await save_file.save(csv_string, `${fileStem}.csv`);
}

function make_csv_string(
  table: HTMLTableElement,
  sums_for_spreadsheet: boolean
): string {
  function tableToArrayOfArrays(table: HTMLTableElement): string[][] {
    const rows: HTMLTableRowElement[] = Array.prototype.slice.call(table.rows);
    const result: string[][] = [];
    // The last row is the on-screen totals footer: leave it out, and add
    // spreadsheet formulas instead if asked.
    for (let i = 0; i < rows.length - 1; ++i) {
      const cells = rows[i].cells;
      const cell_array: string[] = [];
      for (let j = 0; j < cells.length; ++j) {
        let x:
          | HTMLTableDataCellElement
          | HTMLTableHeaderCellElement
          | undefined
          | null
          | string = cells[j];
        if (x?.getAttribute('class')?.search('boxtrail_numeric_no') == -1) {
          x = x?.textContent?.replace(
            new RegExp(`^${util.currencyRegex().source} *`), ''
          );
        } else {
          x = x.textContent;
        }
        cell_array.push(string_or_null(x));
      }
      result.push(cell_array);
    }
    if (sums_for_spreadsheet) {
      // replace last row for use in a spreadsheet
      // Column types come from the first data row (or the header if none).
      const cells = (rows[1] ?? rows[0]).cells;
      const cell_array: string[] = [];
      let x: string = '';
      let y = true;
      for (let j = 0; j < cells.length; ++j) {
        if (cells[j]?.getAttribute('class')?.search('boxtrail_numeric_no') == -1) {
          x = '=SUBTOTAL(109,{COL}2:{COL}{LAST})';
        } else {
          if (y) {
            x = '=SUBTOTAL(103, {COL}2:{COL}{LAST}) & " items"';
            y = false;
          } else {
            x = '';
          }
        }
        x = x
          .replace('{COL}', String.fromCharCode('A'.charCodeAt(0) + j))
          .replace('{COL}', String.fromCharCode('A'.charCodeAt(0) + j))
          .replace('{LAST}', (rows.length - 1).toString());
        cell_array.push(x);
      }
      result.push(cell_array);
    }
    return result;
  }
  function processRow(row: string[]): string {
    const processCell = function (cell: string): string {
      if (!cell) {
        return '';
      }
      let processed = cell.replace(/"/g, '""');
      if (processed.search(/("|,|\n)/g) >= 0) {
        processed = '"' + processed + '"';
      }
      return processed;
    };
    return row.map(processCell).join(',');
  }
  const cell_strings: string[][] = tableToArrayOfArrays(table);
  const row_strings = cell_strings.map(processRow);
  const csv_string = '\ufeff' + row_strings.join('\n');
  return csv_string;
}
