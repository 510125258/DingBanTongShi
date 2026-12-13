import { mkdtemp, rm } from 'node:fs/promises';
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
  tempDir = await mkdtemp(join(tmpdir(), 'dingbantongshi-mixed-'));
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

describe('browser + data workflow', () => {
  it('reads a browser table and writes it to Excel', async () => {
    const path = join(tempDir, 'orders.xlsx');

    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'mixed-demo',
        name: '浏览器 + 表格',
        variables: {
          orders: { type: 'table' },
          path: { type: 'string', value: path },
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
            params: { path: '{{path}}', sheet: 'Orders', values: '{{orders}}' },
          },
        ],
        edges: [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
        ],
      },
      { browser, data },
    );

    expect(result.status).toBe('success');
    expect(await data.readExcel(path, 'Orders')).toEqual([
      ['订单', '金额'],
      ['A-1', '100'],
      ['B-2', '200'],
    ]);
  });
});
