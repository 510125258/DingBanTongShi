import { describe, expect, it } from 'vitest';

import { OcrWorkerClient } from '../src/index';

describe('OcrWorkerClient', () => {
  it('extracts receipt fields through the JSON-line worker', async () => {
    const ocr = await OcrWorkerClient.launch();

    try {
      const fields = await ocr.extractFields(
        '销售方：上海云帆贸易有限公司\n发票号码：INV-2026-0001\n开票日期：2026-12-07\n合计金额：￥1,280.50',
      );

      expect(fields).toEqual({
        vendor: '上海云帆贸易有限公司',
        invoice_no: 'INV-2026-0001',
        date: '2026-12-07',
        amount: '1280.50',
      });
    } finally {
      await ocr.close();
    }
  }, 30000);
});
