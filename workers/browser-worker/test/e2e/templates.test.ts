import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DataWorkerClient } from '@dingbantongshi/python-worker-client';
import { runWorkflow } from '@dingbantongshi/workflow-engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BrowserWorker } from '../../src/index';
import { startFixtureServer, type FixtureServer } from '../fixture-server';

let fixture: FixtureServer;
let browser: BrowserWorker;
let data: DataWorkerClient;
let tempDir: string;

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'dingbantongshi-templates-'));
  fixture = await startFixtureServer();
  browser = await BrowserWorker.launch({ headless: true });
  data = await DataWorkerClient.launch();
}, 60000);

afterAll(async () => {
  await data?.close();
  await browser?.close();
  await fixture?.close();
  await rm(tempDir, { recursive: true, force: true });
});

const browserPort = () => ({
  open: (url: string) => browser.open(url),
  click: (target: string) => browser.click(target),
  type: (target: string, value: string) => browser.type(target, value),
  select: (target: string, value: string) => browser.select(target, value),
  download: (target: string, saveTo: string) => browser.download(target, saveTo),
  upload: (target: string, files: string[]) => browser.upload(target, files),
  readTable: (target: string) => browser.readTable(target),
  waitFor: (target: string, timeoutMs?: number) => browser.waitFor(target, timeoutMs),
  screenshot: (path: string) => browser.screenshot(path),
});

const financeRows = [
  ['日期', '摘要', '金额'],
  ['2026-12-01', '客户回款', '1280.50'],
  ['2026-12-02', '供应商付款', '-860.00'],
  ['2026-12-03', '平台服务费', '-25.00'],
];

describe('launch templates', () => {
  it('finances: reads bank transactions into Excel and CSV', async () => {
    const excelPath = join(tempDir, 'reconciliation.xlsx');
    const csvPath = join(tempDir, 'reconciliation.csv');
    const archiveDir = join(tempDir, 'finance-archive');

    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'template-finance',
        name: '财务对账',
        variables: {
          transactions: { type: 'table' },
          excelPath: { type: 'string', value: excelPath },
          csvPath: { type: 'string', value: csvPath },
          archiveDir: { type: 'string', value: archiveDir },
        },
        nodes: [
          {
            id: 'n1',
            type: 'browser.open',
            params: { url: `${fixture.url}/reconciliation.html` },
          },
          {
            id: 'n2',
            type: 'browser.readTable',
            params: { target: '#transactions', output: 'transactions' },
          },
          {
            id: 'n3',
            type: 'data.excel.write',
            params: {
              path: '{{excelPath}}',
              sheet: '流水',
              values: '{{transactions}}',
            },
          },
          {
            id: 'n4',
            type: 'data.csv.write',
            params: { path: '{{csvPath}}', values: '{{transactions}}' },
          },
          {
            id: 'n5',
            type: 'file.archive',
            params: { path: '{{excelPath}}', archiveDir: '{{archiveDir}}', rule: 'byType' },
          },
        ],
        edges: [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
          { from: 'n4', to: 'n5' },
        ],
      },
      { browser: browserPort(), data },
    );

    expect(result.status).toBe('success');
    expect(await data.readExcel(join(archiveDir, 'xlsx', 'reconciliation.xlsx'), '流水')).toEqual(
      financeRows,
    );
    expect(await data.readCsv(csvPath)).toEqual(financeRows);
  }, 60000);

  it('ecommerce: exports orders to Excel and GBK CSV', async () => {
    const excelPath = join(tempDir, 'orders.xlsx');
    const csvPath = join(tempDir, 'orders.csv');
    const copyPath = join(tempDir, 'archive', 'orders.xlsx');
    const expected = [
      ['订单', '金额'],
      ['A-1', '100'],
      ['B-2', '200'],
    ];

    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'template-ecommerce',
        name: '电商订单',
        variables: {
          orders: { type: 'table' },
          excelPath: { type: 'string', value: excelPath },
          csvPath: { type: 'string', value: csvPath },
          copyPath: { type: 'string', value: copyPath },
        },
        nodes: [
          { id: 'n1', type: 'browser.open', params: { url: `${fixture.url}/` } },
          {
            id: 'n2',
            type: 'browser.readTable',
            params: { target: '#orders', output: 'orders' },
          },
          {
            id: 'n3',
            type: 'data.excel.write',
            params: { path: '{{excelPath}}', sheet: 'Orders', values: '{{orders}}' },
          },
          {
            id: 'n4',
            type: 'data.csv.write',
            params: {
              path: '{{csvPath}}',
              values: '{{orders}}',
              encoding: 'gbk',
            },
          },
          {
            id: 'n5',
            type: 'file.copy',
            params: { from: '{{excelPath}}', to: '{{copyPath}}', overwrite: true },
          },
        ],
        edges: [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
          { from: 'n4', to: 'n5' },
        ],
      },
      { browser: browserPort(), data },
    );

    expect(result.status).toBe('success');
    expect(await data.readExcel(excelPath, 'Orders')).toEqual(expected);
    expect(await data.readCsv(csvPath)).toEqual(expected);
    await expect(access(copyPath)).resolves.toBeUndefined();
  }, 60000);
});
