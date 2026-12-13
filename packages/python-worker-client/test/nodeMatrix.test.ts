import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DataWorkerClient } from '../src/index';

let client: DataWorkerClient;
let directory = '';
let server: Server;
let base = '';

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dingbantongshi-data-matrix-'));
  client = await DataWorkerClient.launch();
  server = createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ method: request.method, url: request.url }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60000);

afterAll(async () => {
  await client?.close();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  await rm(directory, { recursive: true, force: true });
});

describe('data and file node execution matrix', () => {
  it('creates, saves, sorts, formats and deletes Excel rows', async () => {
    const path = join(directory, 'matrix.xlsx');
    await client.createExcel(path, {
      Orders: [
        ['order', 'amount'],
        ['B-2', 200],
        ['A-1', 100],
      ],
    });
    await client.sortExcel(path, 'Orders', 1, true);
    await client.formatExcel(path, 'Orders', 'A1:B3', { bold: true, fillColor: '#EEEEEE' });
    expect(await client.readExcel(path, 'Orders')).toEqual([
      ['order', 'amount'],
      ['B-2', 200],
      ['A-1', 100],
    ]);

    const saved = join(directory, 'matrix-copy.xlsx');
    await client.saveExcelAs(path, saved, true);
    await client.deleteExcelRows(saved, 'Orders', 2, 1);
    expect(await client.readExcel(saved, 'Orders')).toEqual([
      ['order', 'amount'],
      ['A-1', 100],
    ]);
  });

  it('applies an Excel template onto a target workbook', async () => {
    const template = join(directory, 'template.xlsx');
    const target = join(directory, 'target.xlsx');
    await client.createExcel(template, { Sheet1: [['header'], ['value']] });
    await client.createExcel(target, { Sheet1: [['header'], ['value']] });
    await client.formatExcel(template, 'Sheet1', 'A1:A1', { bold: true });

    await client.applyExcelTemplate(template, 'Sheet1', 'A1:A1', target, 'Sheet1', 'A1:A1', {
      copyLayout: true,
    });
    expect(await client.readExcel(target, 'Sheet1')).toEqual([['header'], ['value']]);
  });

  it('reads, writes and appends CSV', async () => {
    const path = join(directory, 'matrix.csv');
    await client.writeCsv(path, [
      ['order', 'amount'],
      ['A-1', 100],
    ]);
    await client.appendCsv(path, [['B-2', 200]]);
    expect(await client.readCsv(path)).toEqual([
      ['order', 'amount'],
      ['A-1', '100'],
      ['B-2', '200'],
    ]);
  });

  it('moves and renames files', async () => {
    const source = join(directory, 'source.txt');
    await client.writeTextFile(source, 'matrix');
    const moved = join(directory, 'moved.txt');
    await client.moveFile(source, moved, true);
    await client.renameFile(moved, 'renamed.txt');
    expect(await client.readTextFile(join(directory, 'renamed.txt'))).toBe('matrix');
  });

  it('reads XML values', async () => {
    const source = join(directory, 'matrix.xml');
    await client.writeTextFile(source, '<root><order id="A-1"><amount>100</amount></order></root>');
    expect(await client.xmlGet({ source, path: '//order/amount' })).toBeTruthy();
  });

  it('performs HTTP requests through the data worker', async () => {
    const response = await client.httpRequest({ method: 'GET', url: `${base}/matrix` });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ method: 'GET', url: '/matrix' });
  });
});
