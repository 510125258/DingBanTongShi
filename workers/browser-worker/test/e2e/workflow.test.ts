import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runWorkflow } from '@dingbantongshi/workflow-engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BrowserWorker } from '../../src/index';
import { startFixtureServer, type FixtureServer } from '../fixture-server';

let fixture: FixtureServer;
let worker: BrowserWorker;
let tempDir: string;

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'dingbantongshi-workflow-'));
  fixture = await startFixtureServer();
  worker = await BrowserWorker.launch({ headless: true });
}, 60000);

afterAll(async () => {
  await worker?.close();
  await fixture?.close();
  await rm(tempDir, { recursive: true, force: true });
});

describe('workflow engine + browser worker', () => {
  it('executes a browser workflow end to end', async () => {
    const saveTo = join(tempDir, 'report.csv');
    const browser = {
      open: (url: string) => worker.open(url),
      click: (target: string) => worker.click(target),
      type: (target: string, value: string) => worker.type(target, value),
      select: (target: string, value: string) => worker.select(target, value),
      download: (target: string, path: string) => worker.download(target, path),
      upload: (target: string, files: string[]) => worker.upload(target, files),
      readTable: (target: string) => worker.readTable(target),
      waitFor: (target: string, timeoutMs?: number) => worker.waitFor(target, timeoutMs),
      screenshot: (path: string) => worker.screenshot(path),
    };

    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'browser-download',
        name: '浏览器下载',
        variables: {
          saveTo: { type: 'string', value: saveTo },
        },
        nodes: [
          {
            id: 'n1',
            type: 'browser.open',
            params: { url: `${fixture.url}/` },
          },
          {
            id: 'n2',
            type: 'browser.type',
            params: { target: '#name', value: '张三' },
          },
          {
            id: 'n3',
            type: 'browser.click',
            params: { target: '#submit' },
          },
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
      { browser },
    );

    expect(result.status).toBe('success');
    expect(result.steps).toHaveLength(4);
    expect(result.steps.every((step) => step.status === 'success')).toBe(true);

    const content = await readFile(saveTo, 'utf8');
    expect(content).toContain('A-1,100');
  });

  it('captures a failure screenshot when a screenshot directory is configured', async () => {
    const browser = {
      open: (url: string) => worker.open(url),
      click: (target: string) => worker.click(target),
      type: (target: string, value: string) => worker.type(target, value),
      select: (target: string, value: string) => worker.select(target, value),
      download: (target: string, path: string) => worker.download(target, path),
      upload: (target: string, files: string[]) => worker.upload(target, files),
      readTable: (target: string) => worker.readTable(target),
      waitFor: (target: string, timeoutMs?: number) => worker.waitFor(target, timeoutMs),
      screenshot: (path: string) => worker.screenshot(path),
    };
    const screenshotDir = join(tempDir, 'failure-screenshots');

    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'browser-failure-screenshot',
        name: '浏览器失败截图',
        nodes: [
          {
            id: 'n1',
            type: 'browser.open',
            params: { url: `${fixture.url}/` },
          },
          {
            id: 'n2',
            type: 'browser.wait',
            params: { for: 'element', target: '#never-appears' },
            timeoutMs: 500,
          },
        ],
        edges: [{ from: 'n1', to: 'n2' }],
      },
      { browser, screenshotDir },
    );

    expect(result.status).toBe('failed');
    const screenshot = result.steps.find((step) => step.nodeId === 'n2')?.screenshot;
    expect(screenshot).toBeDefined();
    expect(screenshot).toContain(screenshotDir);
    expect(screenshot?.endsWith('.png')).toBe(true);
    expect(screenshot && existsSync(screenshot)).toBe(true);
  });

  it('closes the browser when the workflow reaches browser.close', async () => {
    const local = await BrowserWorker.launch({ headless: true });
    const port = {
      open: (url: string) => local.open(url),
      close: () => local.close(),
      click: (target: string) => local.click(target),
      type: (target: string, value: string) => local.type(target, value),
      select: (target: string, value: string) => local.select(target, value),
      download: (target: string, path: string) => local.download(target, path),
      upload: (target: string, files: string[]) => local.upload(target, files),
      readTable: (target: string) => local.readTable(target),
      waitFor: (target: string, timeoutMs?: number) => local.waitFor(target, timeoutMs),
      screenshot: (path: string) => local.screenshot(path),
    };
    try {
      const result = await runWorkflow(
        {
          schemaVersion: '0.1',
          workflowId: 'browser-close',
          name: '关闭网页',
          nodes: [
            {
              id: 'n1',
              type: 'browser.open',
              params: { url: `${fixture.url}/` },
            },
            {
              id: 'n2',
              type: 'browser.close',
              params: {},
            },
          ],
          edges: [{ from: 'n1', to: 'n2' }],
        },
        { browser: port },
      );

      expect(result.status).toBe('success');
      expect(local.getPage().isClosed()).toBe(true);
    } finally {
      await local.close().catch(() => undefined);
    }
  }, 30000);
});
