import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { FileHumanConfirmationPort } from '../../src/human';

const directories: string[] = [];

async function makeDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'dingbantongshi-human-'));
  directories.push(directory);
  return directory;
}

async function waitForRequest(directory: string): Promise<{
  file: string;
  id: string;
}> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const files = await readdir(directory);
    const request = files.find((file) => file.endsWith('.request.json'));
    if (request) {
      const payload = JSON.parse(await readFile(join(directory, request), 'utf8')) as {
        id: string;
      };
      return { file: request, id: payload.id };
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('confirmation request was not written');
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('FileHumanConfirmationPort', () => {
  it('waits for an approval response and cleans up files', async () => {
    const directory = await makeDirectory();
    const port = new FileHumanConfirmationPort({
      directory,
      sessionId: 'session',
      pollMs: 50,
    });

    const pending = port.confirm({
      prompt: '请确认金额',
      nodeId: 'n1',
      timeoutMs: 3000,
    });
    const request = await waitForRequest(directory);
    await writeFile(
      join(directory, `${request.id}.response.json`),
      JSON.stringify({ id: request.id, approved: true }),
      'utf8',
    );

    await expect(pending).resolves.toBe(true);
    expect(await readdir(directory)).toEqual([]);
  });

  it('waits for manual handling completion', async () => {
    const directory = await makeDirectory();
    const port = new FileHumanConfirmationPort({
      directory,
      sessionId: 'session',
      pollMs: 50,
    });

    const pending = port.wait({
      prompt: '请完成 U 盾验证',
      nodeId: 'n1',
      timeoutMs: 3000,
    });
    const request = await waitForRequest(directory);
    await writeFile(
      join(directory, `${request.id}.response.json`),
      JSON.stringify({ id: request.id, approved: true }),
      'utf8',
    );

    await expect(pending).resolves.toBe(true);
    expect(await readdir(directory)).toEqual([]);
  });

  it('passes the rescue title and screenshot to the request file', async () => {
    const directory = await makeDirectory();
    const port = new FileHumanConfirmationPort({
      directory,
      sessionId: 'session',
      pollMs: 50,
    });

    const pending = port.wait({
      prompt: '请完成短信验证',
      nodeId: 'n1',
      title: '需要短信验证',
      screenshotPath: 'C:/shots/rescue.png',
      timeoutMs: 3000,
    });
    const request = await waitForRequest(directory);
    const payload = JSON.parse(await readFile(join(directory, request.file), 'utf8')) as {
      title?: string;
      screenshotPath?: string;
    };
    expect(payload.title).toBe('需要短信验证');
    expect(payload.screenshotPath).toBe('C:/shots/rescue.png');
    await writeFile(
      join(directory, `${request.id}.response.json`),
      JSON.stringify({ id: request.id, approved: true }),
      'utf8',
    );
    await expect(pending).resolves.toBe(true);
  });

  it('returns the operator input value', async () => {
    const directory = await makeDirectory();
    const port = new FileHumanConfirmationPort({
      directory,
      sessionId: 'session',
      pollMs: 50,
    });

    const pending = port.input({
      prompt: '请输入备注',
      nodeId: 'n1',
      defaultValue: '默认',
      timeoutMs: 3000,
    });
    const request = await waitForRequest(directory);
    await writeFile(
      join(directory, `${request.id}.response.json`),
      JSON.stringify({ id: request.id, approved: true, value: '人工备注' }),
      'utf8',
    );

    await expect(pending).resolves.toBe('人工备注');
  });

  it('returns false when the response rejects or times out', async () => {
    const directory = await makeDirectory();
    const port = new FileHumanConfirmationPort({
      directory,
      sessionId: 'session',
      pollMs: 50,
    });

    const pending = port.confirm({
      prompt: '请确认金额',
      nodeId: 'n1',
      timeoutMs: 1000,
    });
    const request = await waitForRequest(directory);
    await writeFile(
      join(directory, `${request.id}.response.json`),
      JSON.stringify({ id: request.id, approved: false }),
      'utf8',
    );

    await expect(pending).resolves.toBe(false);
  });
});
