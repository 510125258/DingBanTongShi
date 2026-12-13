import { describe, expect, it } from 'vitest';

import {
  parseConditionExpression,
  serializeConditionRows,
  type ConditionRow,
} from './ConditionBuilder';

describe('condition builder', () => {
  it('parses simple comparisons and logic', () => {
    expect(parseConditionExpression('{{amount}} > 1000 && {{status}} == "已付款"')).toEqual([
      { variable: '{{amount}}', operator: '>', value: '1000', logic: '&&' },
      { variable: '{{status}}', operator: '==', value: '已付款', logic: '&&' },
    ]);
  });

  it('round-trips conditions with OR and empty checks', () => {
    const rows: ConditionRow[] = [
      { variable: '{{ready}}', operator: '==', value: 'true', logic: '&&' },
      { variable: '{{note}}', operator: 'empty', value: '', logic: '||' },
    ];
    const expression = serializeConditionRows(rows);

    expect(expression).toBe('{{ready}} == true || {{note}} == ""');
    expect(parseConditionExpression(expression)).toEqual(rows);
  });

  it('keeps quoted values and falls back for complex expressions', () => {
    const rows = parseConditionExpression('{{title}} contains "A && B"');
    expect(rows).toEqual([
      { variable: '{{title}}', operator: 'contains', value: 'A && B', logic: '&&' },
    ]);
    expect(parseConditionExpression('({{a}} == 1 || {{b}} == 2) && {{c}} == 3')).toBeNull();
    expect(parseConditionExpression('')).toEqual([]);
  });
});
