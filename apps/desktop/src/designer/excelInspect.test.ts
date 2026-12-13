import { describe, expect, it } from 'vitest';

import { normalizeExcelInspection } from './excelInspect';

describe('excel inspection', () => {
  it('normalizes sheets, headers and sample rows', () => {
    expect(
      normalizeExcelInspection({
        active: '订单',
        sheets: [
          {
            name: '订单',
            headers: ['订单号', 2],
            columns: 2,
            rows: 3,
            sample: [
              ['订单号', 2],
              ['A-1', null],
            ],
          },
          { name: '' },
          null,
        ],
      }),
    ).toEqual({
      active: '订单',
      sheets: [
        {
          name: '订单',
          headers: ['订单号', '2'],
          columns: 2,
          rows: 3,
          sample: [
            ['订单号', '2'],
            ['A-1', ''],
          ],
        },
      ],
    });
  });

  it('falls back to an empty inspection for invalid values', () => {
    expect(normalizeExcelInspection(null)).toEqual({ active: null, sheets: [] });
    expect(normalizeExcelInspection({ sheets: 'nope' })).toEqual({ active: null, sheets: [] });
  });
});
