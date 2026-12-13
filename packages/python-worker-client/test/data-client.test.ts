import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DataWorkerClient } from '../src/index';

let client: DataWorkerClient;
let directory: string;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dingbantongshi-python-client-'));
  client = await DataWorkerClient.launch();
}, 60000);

afterAll(async () => {
  await client?.close();
  await rm(directory, { recursive: true, force: true });
});

describe('DataWorkerClient', () => {
  it('writes and reads an Excel file through the Python worker', async () => {
    const path = join(directory, 'client.xlsx');

    await client.writeExcel(
      path,
      [
        ['order', 'amount'],
        ['A-1', 100],
      ],
      'Orders',
    );
    const rows = await client.readExcel(path, 'Orders');

    expect(rows).toEqual([
      ['order', 'amount'],
      ['A-1', 100],
    ]);
  });

  it('appends, updates and filters Excel through the Python worker', async () => {
    const path = join(directory, 'append.xlsx');
    await client.writeExcel(
      path,
      [
        ['order', 'status'],
        ['A-1', '待付款'],
      ],
      'Orders',
    );

    await client.appendExcel(path, [['B-2', '已付款']], 'Orders');
    await client.updateExcel(path, 'B2', '已付款', 'Orders');
    const filtered = await client.filterExcel(path, 1, '已付款', 'Orders');

    expect(filtered).toEqual([
      ['A-1', '已付款'],
      ['B-2', '已付款'],
    ]);
  });

  it('handles text, directories, hashes and zip through the Python worker', async () => {
    const folder = join(directory, 'files');
    await client.createDirectory(folder);
    const textPath = join(folder, 'note.txt');
    await client.writeTextFile(textPath, 'hello DingBanTongShi', false, 'utf-8');
    await client.writeTextFile(textPath, '\nsecond line', true, 'utf-8');

    expect(await client.readTextFile(textPath)).toBe('hello DingBanTongShi\nsecond line');
    expect(await client.fileInfo(textPath)).toMatchObject({
      exists: true,
      isDirectory: false,
    });
    expect((await client.listDirectory(folder, '*.txt'))[0]?.[0]).toBe('note.txt');
    expect(await client.hashFile(textPath, 'sha256')).toBe(
      createHash('sha256').update('hello DingBanTongShi\nsecond line').digest('hex'),
    );
    expect(await client.resolvePath(textPath, 'basename')).toBe('note.txt');
    expect(await client.resolvePath(folder, 'join', 'sub')).toBe(join(folder, 'sub'));

    const archivePath = join(directory, 'files.zip');
    await client.zipPath(folder, archivePath, true);
    const extracted = join(directory, 'extracted');
    await client.unzipPath(archivePath, extracted, true);
    expect(await client.readTextFile(join(extracted, 'files', 'note.txt'))).toBe(
      'hello DingBanTongShi\nsecond line',
    );

    const temporary = join(folder, 'temporary.txt');
    await client.writeTextFile(temporary, 'x');
    await client.deleteFile(temporary, false);
    expect((await client.fileInfo(temporary)).exists).toBe(false);
  });

  it('copies and archives files', async () => {
    const path = join(directory, 'copy.xlsx');
    const archived = join(directory, 'archive');
    await client.writeExcel(path, [['value'], [1]]);

    await client.copyFile(path, join(directory, 'copied.xlsx'));
    await client.archiveFile(join(directory, 'copied.xlsx'), archived, 'byType');

    const rows = await client.readExcel(join(archived, 'xlsx', 'copied.xlsx'));
    expect(rows).toEqual([['value'], [1]]);
  });
});
