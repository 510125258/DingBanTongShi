import { describe, expect, it } from 'vitest';

import {
  collectTables,
  isTableTransformNode,
  parseRows,
  tableOutputName,
  tableVariableName,
} from './TableTransformDialog';
import { addStep, createDraft } from './model';

describe('table transform dialog helpers', () => {
  it('parses array and JSON table values', () => {
    expect(
      parseRows([
        ['A', 1],
        [null, 'B'],
      ]),
    ).toEqual([
      ['A', '1'],
      ['', 'B'],
    ]);
    expect(parseRows('[["A",1]]')).toEqual([['A', '1']]);
    expect(parseRows('not-json')).toEqual([]);
  });

  it('extracts table variable names and detects table nodes', () => {
    expect(tableVariableName('{{orders}}')).toBe('orders');
    expect(tableVariableName('{{ orders }}')).toBe('orders');
    expect(tableVariableName('#sheet!A1')).toBe('');
    expect(isTableTransformNode('data.join')).toBe(true);
    expect(isTableTransformNode('data.deleteRows')).toBe(true);
    expect(isTableTransformNode('data.updateCell')).toBe(true);
    expect(isTableTransformNode('browser.click')).toBe(false);
  });

  it('lists upstream table outputs and previews their trial values', () => {
    let draft = createDraft('table flow');
    draft = addStep(draft, 'excel-read', { path: 'orders.xlsx' });
    draft = addStep(draft, 'data-filter', { table: '{{excel_1}}' });

    expect(tableOutputName(draft.steps[0]!, 0)).toBe('excel_1');
    expect(tableOutputName(draft.steps[1]!, 1)).toBe('tableResult_2');

    const tables = collectTables(draft, draft.steps[1]!.id, {
      excel_1: [
        ['订单号', '金额'],
        ['A001', 12],
      ],
      unrelated: [[1, 2]],
    });
    expect(tables.excel_1).toEqual([
      ['订单号', '金额'],
      ['A001', '12'],
    ]);
    expect(tables.unrelated).toBeUndefined();
  });
});
