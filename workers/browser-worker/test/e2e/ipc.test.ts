import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runWorkflow } from '@dingbantongshi/workflow-engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BrowserWorkerClient } from '../../src/client';
import { startFixtureServer, type FixtureServer } from '../fixture-server';

let fixture: FixtureServer;
let client: BrowserWorkerClient;
let tempDir: string;

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'dingbantongshi-ipc-'));
  fixture = await startFixtureServer();
  client = await BrowserWorkerClient.launch();
}, 60000);

afterAll(async () => {
  await client?.close();
  await fixture?.close();
  await rm(tempDir, { recursive: true, force: true });
});

describe('browser worker IPC', () => {
  it('executes a workflow through a long-lived worker', async () => {
    const saveTo = join(tempDir, 'ipc-report.csv');

    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'ipc-download',
        name: 'IPC 下载',
        variables: {
          saveTo: { type: 'string', value: saveTo },
        },
        nodes: [
          { id: 'n1', type: 'browser.open', params: { url: `${fixture.url}/` } },
          { id: 'n2', type: 'browser.type', params: { target: '#name', value: '张三' } },
          { id: 'n3', type: 'browser.click', params: { target: '#submit' } },
          {
            id: 'n4',
            type: 'browser.download',
            params: { target: '#download', saveTo: '{{saveTo}}' },
          },
        ],
        edges: [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
        ],
      },
      { browser: client },
    );

    expect(result.status).toBe('success');
    expect(result.steps).toHaveLength(4);
    expect(await readFile(saveTo, 'utf8')).toContain('A-1,100');
  });
});
