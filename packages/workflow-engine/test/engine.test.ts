import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLogger, type LogSink } from '@dingbantongshi/execution-logger';
import type { Workflow } from '@dingbantongshi/workflow-schema';
import { describe, expect, it } from 'vitest';

import {
  runWorkflow,
  type BrowserPort,
  type DataPort,
  type DesktopPort,
  type MobilePort,
  type HttpRequestOptions,
  type AiPort,
  type RunProgressEvent,
  type ScriptPort,
  type VisionPort,
} from '../src/index';

const silentSink: LogSink = { write: () => undefined };
const logger = createLogger({ level: 'error', sink: silentSink });

function createBrowser(overrides: Partial<BrowserPort> = {}): {
  browser: BrowserPort;
  calls: string[];
} {
  const calls: string[] = [];
  const browser: BrowserPort = {
    open: async (url) => {
      calls.push(`open:${url}`);
    },
    click: async (target) => {
      calls.push(`click:${target}`);
    },
    type: async (target, value) => {
      calls.push(`type:${target}:${value}`);
    },
    select: async (target, value) => {
      calls.push(`select:${target}:${value}`);
    },
    download: async (target, saveTo) => {
      calls.push(`download:${target}:${saveTo}`);
      return saveTo;
    },
    upload: async (target, files) => {
      calls.push(`upload:${target}:${files.join(',')}`);
    },
    readTable: async (target) => {
      calls.push(`readTable:${target}`);
      return [['A-1', '100']];
    },
    waitFor: async (target, timeoutMs) => {
      calls.push(`wait:${target}:${timeoutMs ?? ''}`);
    },
    screenshot: async (path) => {
      calls.push(`screenshot:${path}`);
    },
    ...overrides,
  };
  return { browser, calls };
}

function workflow(nodes: Workflow['nodes'], edges: Workflow['edges'] = []): Workflow {
  return {
    schemaVersion: '0.1',
    workflowId: 'test-workflow',
    name: 'test workflow',
    nodes,
    edges,
  };
}

describe('runWorkflow', () => {
  it('executes browser nodes in order', async () => {
    const { browser, calls } = createBrowser();
    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'browser.open',
            params: { url: 'https://example.com' },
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
            params: { target: '#download', saveTo: 'C:/DingBanTongShi/report.csv' },
          },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
        ],
      ),
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(result.steps.map((step) => step.status)).toEqual([
      'success',
      'success',
      'success',
      'success',
    ]);
    expect(calls).toEqual([
      'open:https://example.com',
      'type:#name:张三',
      'click:#submit',
      'download:#download:C:/DingBanTongShi/report.csv',
    ]);
  });

  it('resolves variables in node parameters', async () => {
    const { browser, calls } = createBrowser();
    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'variables',
        name: 'variables',
        variables: {
          downloadDir: { type: 'string', value: 'C:/DingBanTongShi' },
        },
        nodes: [
          {
            id: 'n1',
            type: 'browser.download',
            params: { target: '#download', saveTo: '{{downloadDir}}/report.csv' },
          },
        ],
      },
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toContain('download:#download:C:/DingBanTongShi/report.csv');
  });

  it('retries a failing node', async () => {
    let attempts = 0;
    const { browser } = createBrowser({
      click: async () => {
        attempts += 1;
        if (attempts < 3) {
          throw new Error('element not found');
        }
      },
    });

    const started = Date.now();
    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'browser.click',
          params: { target: '#submit' },
          retry: 2,
          retryDelayMs: 20,
        },
      ]),
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(attempts).toBe(3);
    expect(result.steps[0]?.attempts).toBe(3);
    expect(Date.now() - started).toBeGreaterThanOrEqual(30);
  });

  it('continues after an error when configured', async () => {
    const { browser, calls } = createBrowser({
      click: async () => {
        throw new Error('element not found');
      },
    });

    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'browser.click',
            params: { target: '#missing' },
            onError: 'continue',
          },
          {
            id: 'n2',
            type: 'browser.open',
            params: { url: 'https://example.com' },
          },
        ],
        [{ from: 'n1', to: 'n2' }],
      ),
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(result.steps[0]?.status).toBe('skipped');
    expect(result.steps[0]?.error?.code).toBe('ELEMENT_NOT_FOUND');
    expect(calls).toContain('open:https://example.com');
  });

  it('stops by default on an error', async () => {
    const { browser } = createBrowser({
      click: async () => {
        throw new Error('element not found');
      },
    });

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'browser.click',
          params: { target: '#missing' },
        },
      ]),
      { browser, logger },
    );

    expect(result.status).toBe('failed');
    expect(result.steps[0]?.status).toBe('failed');
    expect(result.error?.code).toBe('ELEMENT_NOT_FOUND');
    expect(result.error?.businessMessage).toContain('截图');
  });

  it('captures a failure screenshot when configured', async () => {
    const { browser, calls } = createBrowser({
      click: async () => {
        throw new Error('element not found');
      },
    });

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'browser.click',
          params: { target: '#missing' },
        },
      ]),
      { browser, logger, screenshotDir: 'C:/DingBanTongShi/screenshots' },
    );

    expect(result.status).toBe('failed');
    expect(result.steps[0]?.screenshot).toContain('step-n1-');
    expect(calls.some((call) => call.startsWith('screenshot:'))).toBe(true);
  });

  it('enforces node timeouts', async () => {
    const { browser } = createBrowser({
      click: async () => new Promise<void>(() => undefined),
    });

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'browser.click',
          params: { target: '#never' },
          timeoutMs: 10,
        },
      ]),
      { browser, logger },
    );

    expect(result.status).toBe('failed');
    expect(result.error?.code).toBe('TIMEOUT');
  });

  it('selects an edge using a condition and __lastCondition', async () => {
    const { browser, calls } = createBrowser();
    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'branch',
        name: 'branch',
        variables: {
          amount: { type: 'number', value: 50 },
        },
        nodes: [
          {
            id: 'n1',
            type: 'logic.if',
            params: { condition: '{{amount}} > 100' },
          },
          {
            id: 'n2',
            type: 'browser.click',
            params: { target: '#true-branch' },
          },
          {
            id: 'n3',
            type: 'browser.download',
            params: { target: '#download', saveTo: 'C:/DingBanTongShi/report.csv' },
          },
        ],
        edges: [
          { from: 'n1', to: 'n2', condition: '{{__lastCondition}} == true' },
          { from: 'n1', to: 'n3', condition: '{{__lastCondition}} == false' },
        ],
      },
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toContain('download:#download:C:/DingBanTongShi/report.csv');
    expect(calls).not.toContain('click:#true-branch');
  });

  it('runs catch and finally when a try body fails', async () => {
    const { browser, calls } = createBrowser({
      click: async (target) => {
        calls.push(`click:${target}`);
        if (target === '#fail') {
          throw new Error('element not found');
        }
      },
    });

    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'try-catch',
        name: 'try catch',
        nodes: [
          {
            id: 'n1',
            type: 'logic.try',
            body: ['n2'],
            catchBody: ['n3'],
            finallyBody: ['n4'],
          },
          { id: 'n2', type: 'browser.click', params: { target: '#fail' } },
          { id: 'n3', type: 'browser.click', params: { target: '#recover' } },
          { id: 'n4', type: 'browser.click', params: { target: '#cleanup' } },
          { id: 'n5', type: 'browser.click', params: { target: '#done' } },
        ],
        edges: [
          { from: 'n1', to: 'n2' },
          { from: 'n1', to: 'n3' },
          { from: 'n1', to: 'n4' },
          { from: 'n1', to: 'n5' },
        ],
      },
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual(['click:#fail', 'click:#recover', 'click:#cleanup', 'click:#done']);
    expect(result.steps[0]?.status).toBe('success');
    expect(result.variables.__lastErrorCode).toBe('ELEMENT_NOT_FOUND');
  });

  it('always runs finally when an uncaught try body fails', async () => {
    const { browser, calls } = createBrowser({
      click: async (target) => {
        calls.push(`click:${target}`);
        if (target === '#fail') {
          throw new Error('element not found');
        }
      },
    });

    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'try-finally',
        name: 'try finally',
        nodes: [
          { id: 'n1', type: 'logic.try', body: ['n2'], finallyBody: ['n3'] },
          { id: 'n2', type: 'browser.click', params: { target: '#fail' } },
          { id: 'n3', type: 'browser.click', params: { target: '#cleanup' } },
          { id: 'n4', type: 'browser.click', params: { target: '#done' } },
        ],
        edges: [{ from: 'n1', to: 'n4' }],
      },
      { browser, logger },
    );

    expect(result.status).toBe('failed');
    expect(calls).toEqual(['click:#fail', 'click:#cleanup']);
    expect(result.error?.code).toBe('ELEMENT_NOT_FOUND');
  });

  it('routes a switch to the matching case and default', async () => {
    const { browser, calls } = createBrowser();
    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'switch',
        name: 'switch',
        variables: { status: { type: 'string', value: '待付款' } },
        nodes: [
          {
            id: 'n1',
            type: 'logic.switch',
            params: { expression: '{{status}}', cases: ['已付款', '待付款'] },
          },
          { id: 'n2', type: 'browser.click', params: { target: '#paid' } },
          { id: 'n3', type: 'browser.click', params: { target: '#pending' } },
          { id: 'n4', type: 'browser.click', params: { target: '#default' } },
        ],
        edges: [
          { from: 'n1', to: 'n2', condition: '{{__switchCase}} == 0' },
          { from: 'n1', to: 'n3', condition: '{{__switchCase}} == 1' },
          { from: 'n1', to: 'n4', condition: '{{__switchCase}} == -1' },
        ],
      },
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual(['click:#pending']);
    expect(result.variables.__switchValue).toBe('待付款');
    expect(result.variables.__switchCase).toBe(1);
  });

  it('runs subflows with inputs, outputs and cycle protection', async () => {
    const child: Workflow = {
      schemaVersion: '0.1',
      workflowId: 'child-flow',
      name: 'child',
      nodes: [
        {
          id: 'c1',
          type: 'logic.setVariable',
          params: { name: 'result', value: '{{input}}-done' },
        },
        { id: 'c2', type: 'logic.setVariable', params: { name: 'hidden', value: 'x' } },
      ],
      edges: [{ from: 'c1', to: 'c2' }],
    };
    const parent: Workflow = {
      schemaVersion: '0.1',
      workflowId: 'parent-flow',
      name: 'parent',
      nodes: [
        {
          id: 'n1',
          type: 'logic.subflow',
          params: {
            workflowId: 'child-flow',
            inputs: { input: 'hello' },
            outputs: ['result'],
          },
        },
      ],
    };

    const result = await runWorkflow(parent, {
      logger,
      subworkflows: { 'child-flow': child },
    });
    expect(result.status).toBe('success');
    expect(result.variables.result).toBe('hello-done');
    expect(result.variables.hidden).toBeUndefined();
    expect(result.steps[0]?.subSteps?.map((step) => step.nodeId)).toEqual(['c1', 'c2']);
    expect(result.subworkflows?.['child-flow']?.workflowId).toBe('child-flow');

    const missing = await runWorkflow(parent, { logger, subworkflows: {} });
    expect(missing.status).toBe('failed');
    expect(missing.error?.code).toBe('UNSUPPORTED_NODE');

    const cyclicChild: Workflow = {
      schemaVersion: '0.1',
      workflowId: 'cyclic-child',
      name: 'cyclic child',
      nodes: [
        {
          id: 'c1',
          type: 'logic.subflow',
          params: { workflowId: 'parent-flow' },
        },
      ],
    };
    const cyclic = await runWorkflow(
      {
        ...parent,
        nodes: [
          {
            id: 'n1',
            type: 'logic.subflow',
            params: { workflowId: 'cyclic-child' },
          },
        ],
      },
      {
        logger,
        subworkflows: { 'parent-flow': parent, 'cyclic-child': cyclicChild },
      },
    );
    expect(cyclic.status).toBe('failed');
    expect(cyclic.error?.code).toBe('CIRCULAR_REFERENCE');

    const failingChild: Workflow = {
      schemaVersion: '0.1',
      workflowId: 'failing-child',
      name: 'failing child',
      nodes: [
        {
          id: 'c1',
          type: 'human.raise',
          params: { message: 'child failed', code: 'CHILD_FAIL' },
        },
      ],
    };
    const failed = await runWorkflow(
      {
        ...parent,
        nodes: [
          {
            id: 'n1',
            type: 'logic.subflow',
            params: { workflowId: 'failing-child' },
          },
        ],
      },
      { logger, subworkflows: { 'failing-child': failingChild } },
    );
    expect(failed.status).toBe('failed');
    expect(failed.error?.code).toBe('BUSINESS_ERROR');
    expect(failed.error?.businessCode).toBe('CHILD_FAIL');
    expect(failed.steps[0]?.subSteps?.[0]?.status).toBe('failed');
  });

  it('stops the workflow early while still running finally blocks', async () => {
    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'stop-flow',
        name: 'stop flow',
        nodes: [
          { id: 'n1', type: 'logic.try', body: ['n2'], finallyBody: ['n3'] },
          { id: 'n2', type: 'logic.stop', params: { message: 'done' } },
          { id: 'n3', type: 'logic.setVariable', params: { name: 'finallyRan', value: true } },
          { id: 'n4', type: 'logic.setVariable', params: { name: 'afterStop', value: true } },
        ],
        edges: [{ from: 'n1', to: 'n4' }],
      },
      { logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.__stopMessage).toBe('done');
    expect(result.variables.finallyRan).toBe(true);
    expect(result.variables.afterStop).toBeUndefined();
    expect(result.steps.find((step) => step.nodeId === 'n2')?.status).toBe('success');
  });

  it('pauses for single-step debugging and breakpoints', async () => {
    const prompts: string[] = [];
    const human = {
      confirm: async () => true,
      wait: async (request: { prompt: string }) => {
        prompts.push(request.prompt);
        return true;
      },
    };
    const nodes: Workflow['nodes'] = [
      { id: 'n1', type: 'logic.setVariable', params: { name: 'first', value: true } },
      {
        id: 'n2',
        type: 'logic.setVariable',
        params: { name: 'second', value: true },
        breakpoint: true,
      },
    ];
    const graph = workflow(nodes, [{ from: 'n1', to: 'n2' }]);

    const stepped = await runWorkflow(graph, { logger, human, debugStepMode: true });
    expect(stepped.status).toBe('success');
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain('调试暂停');

    prompts.length = 0;
    const breakpoint = await runWorkflow(graph, {
      logger,
      human,
      pauseOnBreakpoints: true,
    });
    expect(breakpoint.status).toBe('success');
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('logic.setVariable');

    const cancelled = await runWorkflow(graph, {
      logger,
      human: { confirm: async () => true, wait: async () => false },
      debugStepMode: true,
    });
    expect(cancelled.status).toBe('success');
    expect(cancelled.variables.__stopMessage).toBe('调试已取消');
  });

  it('skips nodes whose runIf condition is false', async () => {
    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'logic.setVariable',
            params: { name: 'shouldNotRun', value: true },
            runIf: 'false',
          },
          {
            id: 'n2',
            type: 'logic.setVariable',
            params: { name: 'shouldRun', value: true },
          },
        ],
        [{ from: 'n1', to: 'n2' }],
      ),
      { logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.shouldNotRun).toBeUndefined();
    expect(result.variables.shouldRun).toBe(true);
    expect(result.steps.find((step) => step.nodeId === 'n1')?.status).toBe('skipped');
  });

  it('supports while loops and break/continue control', async () => {
    const breakResult = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'while-break',
        name: 'while break',
        nodes: [
          {
            id: 'n1',
            type: 'logic.while',
            params: { condition: 'true', maxIterations: 5 },
            body: ['n2', 'n3'],
          },
          { id: 'n2', type: 'logic.break' },
          { id: 'n3', type: 'logic.setVariable', params: { name: 'skipped', value: true } },
          { id: 'n4', type: 'logic.setVariable', params: { name: 'after', value: true } },
        ],
        edges: [
          { from: 'n1', to: 'n2' },
          { from: 'n1', to: 'n4' },
          { from: 'n2', to: 'n3' },
        ],
      },
      { logger },
    );

    expect(breakResult.status).toBe('success');
    expect(breakResult.variables.skipped).toBeUndefined();
    expect(breakResult.variables.after).toBe(true);

    const continueResult = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'forEach-continue',
        name: 'forEach continue',
        nodes: [
          {
            id: 'n1',
            type: 'logic.forEach',
            params: { items: [1, 2], itemVariable: 'item' },
            body: ['n2', 'n3'],
          },
          { id: 'n2', type: 'logic.continue' },
          { id: 'n3', type: 'logic.setVariable', params: { name: 'skipped', value: true } },
          { id: 'n4', type: 'logic.setVariable', params: { name: 'after', value: true } },
        ],
        edges: [
          { from: 'n1', to: 'n2' },
          { from: 'n1', to: 'n4' },
          { from: 'n2', to: 'n3' },
        ],
      },
      { logger },
    );

    expect(continueResult.status).toBe('success');
    expect(continueResult.variables.skipped).toBeUndefined();
    expect(continueResult.variables.after).toBe(true);
  });

  it('transforms text, numbers, dates and reads JSON paths', async () => {
    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'logic.string',
            params: {
              value: 'Hello World',
              operation: 'replace',
              find: 'World',
              replace: 'DingBanTongShi',
            },
          },
          {
            id: 'n2',
            type: 'logic.number',
            params: { value: '123.456', operation: 'round', digits: 2 },
          },
          {
            id: 'n3',
            type: 'logic.date',
            params: {
              value: '2026-12-08',
              operation: 'addDays',
              amount: 7,
              format: 'YYYY-MM-DD',
            },
          },
          {
            id: 'n4',
            type: 'logic.jsonGet',
            params: {
              json: '{"data":{"orders":[{"id":42}]}}',
              path: 'data.orders[0].id',
            },
          },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
        ],
      ),
      { logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.textResult).toBe('Hello DingBanTongShi');
    expect(result.variables.numberResult).toBe(123.46);
    expect(result.variables.dateResult).toBe('2026-12-15');
    expect(result.variables.jsonValue).toBe(42);
  });

  it('executes browser right click, drag, date, screenshot, cookie and storage nodes', async () => {
    const calls: string[] = [];
    const { browser } = createBrowser({
      rightClick: async (target) => {
        calls.push(`right:${target}`);
      },
      drag: async (source, target) => {
        calls.push(`drag:${source}:${target}`);
      },
      fillDate: async (target, value) => {
        calls.push(`date:${target}:${value}`);
      },
      screenshot: async (path, options) => {
        calls.push(`shot:${path}:${options?.fullPage ?? true}:${options?.target ?? ''}`);
      },
      getCookies: async () => [{ name: 'token', value: 'abc' }],
      getStorage: async (type, key) => {
        calls.push(`storage:${type}:${key ?? ''}`);
        return 'abc123';
      },
    });

    const result = await runWorkflow(
      workflow(
        [
          { id: 'n1', type: 'browser.rightClick', params: { target: '#menu' } },
          {
            id: 'n2',
            type: 'browser.drag',
            params: { source: '#source', target: '#target' },
          },
          {
            id: 'n3',
            type: 'browser.fillDate',
            params: { target: '#date', value: '2026-12-08' },
          },
          {
            id: 'n4',
            type: 'browser.screenshot',
            params: { path: 'C:/temp/page.png', fullPage: false },
          },
          {
            id: 'n5',
            type: 'browser.cookie',
            params: { action: 'get', output: 'cookies' },
          },
          {
            id: 'n6',
            type: 'browser.storage',
            params: { action: 'get', scope: 'local', key: 'token', output: 'storageValue' },
          },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
          { from: 'n4', to: 'n5' },
          { from: 'n5', to: 'n6' },
        ],
      ),
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual([
      'right:#menu',
      'drag:#source:#target',
      'date:#date:2026-12-08',
      'shot:C:/temp/page.png:false:',
      'storage:local:token',
    ]);
    expect(result.variables.cookies).toEqual([{ name: 'token', value: 'abc' }]);
    expect(result.variables.storageValue).toBe('abc123');
  });

  it('exports cookies, intercepts requests and waits for downloads', async () => {
    const calls: string[] = [];
    const browser = {
      open: async () => undefined,
      click: async () => undefined,
      type: async () => undefined,
      select: async () => undefined,
      download: async () => '',
      upload: async () => undefined,
      readTable: async () => [],
      waitFor: async () => undefined,
      screenshot: async () => undefined,
      exportCookies: async (path: string) => {
        calls.push(`exportCookies:${path}`);
      },
      importCookies: async (path: string) => {
        calls.push(`importCookies:${path}`);
      },
      saveStorageState: async (path: string) => {
        calls.push(`storageState:${path}`);
      },
      route: async (options: Record<string, unknown>) => {
        calls.push(`route:${JSON.stringify(options)}`);
      },
      clearRoutes: async () => {
        calls.push('clearRoutes');
      },
      waitDownload: async (path: string, target?: string, timeoutMs?: number) => {
        calls.push(`waitDownload:${path}:${target}:${timeoutMs}`);
        return path;
      },
    } as unknown as BrowserPort;
    const nodes = [
      { id: 'n1', type: 'browser.cookie', params: { action: 'export', path: 'C:/cookies.json' } },
      { id: 'n2', type: 'browser.cookie', params: { action: 'import', path: 'C:/cookies.json' } },
      { id: 'n3', type: 'browser.storage', params: { action: 'export', path: 'C:/state.json' } },
      {
        id: 'n4',
        type: 'browser.route',
        params: {
          url: '**/api/orders*',
          action: 'mock',
          method: 'post',
          status: 201,
          body: '{"ok":true}',
          contentType: 'application/json',
          headers: '{"X-Test":"1"}',
        },
      },
      { id: 'n5', type: 'browser.clearRoutes' },
      {
        id: 'n6',
        type: 'browser.waitDownload',
        params: { path: 'C:/orders.csv', target: 'text=导出', timeoutMs: 5000 },
      },
    ];
    const edges = nodes.slice(1).map((node, index) => ({ from: `n${index + 1}`, to: node.id }));

    const result = await runWorkflow(workflow(nodes, edges), { browser, logger });

    expect(result.status).toBe('success');
    expect(calls).toEqual([
      'exportCookies:C:/cookies.json',
      'importCookies:C:/cookies.json',
      'storageState:C:/state.json',
      'route:{"url":"**/api/orders*","action":"mock","method":"post","status":201,"body":"{\\"ok\\":true}","contentType":"application/json","headers":{"X-Test":"1"}}',
      'clearRoutes',
      'waitDownload:C:/orders.csv:text=导出:5000',
    ]);
  });

  it('deduplicates, validates and renames tables', async () => {
    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'data.table',
            params: {
              rows: [
                [1, 'a'],
                [1, 'b'],
                [2, 'c'],
              ],
              operation: 'dedupe',
              columnIndex: 0,
              output: 'deduped',
            },
          },
          {
            id: 'n2',
            type: 'data.table',
            params: {
              rows: [
                ['', 'bad'],
                ['2', 'ok'],
              ],
              operation: 'validate',
              columnIndex: 0,
              rule: 'nonEmpty',
              output: 'invalid',
            },
          },
          {
            id: 'n3',
            type: 'data.table',
            params: {
              rows: [
                ['a', 'b'],
                [1, 2],
              ],
              operation: 'rename',
              columns: ['订单号', '金额'],
              output: 'renamed',
            },
          },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
        ],
      ),
      { logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.deduped).toEqual([
      [1, 'a'],
      [2, 'c'],
    ]);
    expect(result.variables.invalid).toEqual([['', 'bad']]);
    expect(result.variables.invalidCount).toBe(1);
    expect(result.variables.renamed).toEqual([
      ['订单号', '金额'],
      [1, 2],
    ]);
  });

  it('executes tab, iframe and dialog browser nodes', async () => {
    const calls: string[] = [];
    const { browser } = createBrowser({
      newTab: async (url, timeoutMs) => {
        calls.push(`newTab:${url ?? ''}:${timeoutMs ?? ''}`);
      },
      switchTab: async (target, timeoutMs) => {
        calls.push(`switchTab:${target}:${timeoutMs ?? ''}`);
      },
      closeTab: async (target) => {
        calls.push(`closeTab:${target ?? ''}`);
      },
      clickPopup: async (target, timeoutMs) => {
        calls.push(`clickPopup:${target}:${timeoutMs ?? ''}`);
      },
      switchFrame: async (frame) => {
        calls.push(`switchFrame:${frame ?? ''}`);
      },
      setDialogPolicy: async (accept, promptText) => {
        calls.push(`dialog:${accept}:${promptText ?? ''}`);
      },
    });

    const result = await runWorkflow(
      workflow(
        [
          { id: 'n1', type: 'browser.newTab', params: { url: 'https://example.com/new' } },
          { id: 'n2', type: 'browser.switchTab', params: { target: '2', timeoutMs: 5000 } },
          { id: 'n3', type: 'browser.closeTab', params: {} },
          { id: 'n4', type: 'browser.clickPopup', params: { target: '查看详情' } },
          { id: 'n5', type: 'browser.switchFrame', params: { frame: '#frame' } },
          { id: 'n6', type: 'browser.switchFrame', params: { reset: true } },
          { id: 'n7', type: 'browser.dialog', params: { action: 'accept', promptText: 'ok' } },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
          { from: 'n4', to: 'n5' },
          { from: 'n5', to: 'n6' },
          { from: 'n6', to: 'n7' },
        ],
      ),
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual([
      'newTab:https://example.com/new:30000',
      'switchTab:2:5000',
      'closeTab:',
      'clickPopup:查看详情:10000',
      'switchFrame:#frame',
      'switchFrame:',
      'dialog:true:ok',
    ]);
  });

  it('waits for human confirmation and stops when rejected', async () => {
    const prompts: string[] = [];
    const human = {
      confirm: async (request: { prompt: string }) => {
        prompts.push(request.prompt);
        return true;
      },
    };

    const approved = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'human.confirm',
          params: { prompt: '请确认发票金额', timeoutMs: 5000 },
        },
      ]),
      { human, logger },
    );

    expect(approved.status).toBe('success');
    expect(prompts).toEqual(['请确认发票金额']);

    const rejected = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'human.confirm',
          params: { prompt: '请确认' },
        },
      ]),
      { human: { confirm: async () => false }, logger },
    );
    expect(rejected.status).toBe('failed');
    expect(rejected.error?.code).toBe('HUMAN_REQUIRED');

    const unavailable = await runWorkflow(
      workflow([{ id: 'n1', type: 'human.confirm', params: { prompt: '请确认' } }]),
      { logger },
    );
    expect(unavailable.status).toBe('failed');
    expect(unavailable.error?.code).toBe('HUMAN_REQUIRED');
  });

  it('collects human input and raises custom business errors', async () => {
    const human = {
      confirm: async () => true,
      input: async () => '人工填写的备注',
    };

    const input = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'human.input',
          params: { prompt: '请输入备注', output: 'note', defaultValue: '默认' },
        },
      ]),
      { human, logger },
    );

    expect(input.status).toBe('success');
    // secretlint-disable-next-line
    expect(input.variables.note).toBe('人工填写的备注');

    const cancelled = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'human.input',
          params: { prompt: '请输入备注', output: 'note' },
        },
      ]),
      // secretlint-disable-next-line
      { human: { confirm: async () => true, input: async () => null }, logger },
    );
    expect(cancelled.status).toBe('failed');
    expect(cancelled.error?.code).toBe('HUMAN_REQUIRED');

    const raised = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'human.raise',
          // secretlint-disable-next-line
          params: { message: '金额不一致', code: 'AMOUNT_MISMATCH' },
        },
      ]),
      { logger },
    );
    expect(raised.status).toBe('failed');
    expect(raised.error?.code).toBe('BUSINESS_ERROR');
    expect(raised.error?.businessCode).toBe('AMOUNT_MISMATCH');
    expect(raised.error?.message).toContain('[AMOUNT_MISMATCH]');
    expect(raised.error?.category).toBe('business');
    expect(raised.error?.retryable).toBe(false);
  });

  it('runs onFailure compensation with failure context', async () => {
    const main = workflow([
      {
        id: 'n1',
        type: 'human.raise',
        params: { message: '库存不足', code: 'STOCK_SHORT' },
      },
    ]);
    main.onFailure = { workflowId: 'rollback' };
    const compensation: Workflow = {
      schemaVersion: '0.1',
      workflowId: 'rollback',
      name: 'rollback stock',
      nodes: [
        {
          id: 'c1',
          type: 'logic.assert',
          params: {
            condition:
              '{{__lastErrorCode}} == "BUSINESS_ERROR" && {{__lastErrorBusinessCode}} == "STOCK_SHORT" && {{__lastErrorCategory}} == "business"',
            message: 'compensation did not receive the failure context',
          },
        },
      ],
    };

    const result = await runWorkflow(main, {
      logger,
      subworkflows: { rollback: compensation },
    });

    expect(result.status).toBe('failed');
    expect(result.error?.code).toBe('BUSINESS_ERROR');
    expect(result.compensation?.workflowId).toBe('rollback');
    expect(result.compensation?.status).toBe('success');
    expect(result.compensation?.steps.map((step) => step.nodeId)).toEqual(['c1']);
  });

  it('filters compensation by error category and reports compensation failures', async () => {
    const business = workflow([
      { id: 'n1', type: 'human.raise', params: { message: '订单已关闭', code: 'ORDER_CLOSED' } },
    ]);
    business.onFailure = { workflowId: 'rollback', when: 'technical' };
    const skipped = await runWorkflow(business, {
      logger,
      subworkflows: {
        rollback: {
          schemaVersion: '0.1',
          workflowId: 'rollback',
          name: 'rollback',
          nodes: [{ id: 'c1', type: 'logic.assert', params: { condition: 'false' } }],
        },
      },
    });
    expect(skipped.status).toBe('failed');
    expect(skipped.compensation).toBeUndefined();

    const technical = workflow([
      {
        id: 'n1',
        type: 'logic.assert',
        params: { condition: 'false', message: 'page changed' },
      },
    ]);
    technical.onFailure = { workflowId: 'rollback', when: 'technical' };
    const failedCompensation = await runWorkflow(technical, {
      logger,
      subworkflows: {
        rollback: {
          schemaVersion: '0.1',
          workflowId: 'rollback',
          name: 'rollback',
          nodes: [{ id: 'c1', type: 'logic.assert', params: { condition: 'false' } }],
        },
      },
    });
    expect(failedCompensation.status).toBe('failed');
    expect(failedCompensation.error?.code).toBe('CONDITION_ERROR');
    expect(failedCompensation.compensation?.status).toBe('failed');
    expect(failedCompensation.compensation?.error?.code).toBe('CONDITION_ERROR');
  });

  it('reports an unavailable compensation workflow without hiding the original error', async () => {
    const main = workflow([
      { id: 'n1', type: 'human.raise', params: { message: '重复单据', code: 'DUPLICATE' } },
    ]);
    main.onFailure = { workflowId: 'missing-rollback' };
    const result = await runWorkflow(main, { logger });
    expect(result.status).toBe('failed');
    expect(result.error?.businessCode).toBe('DUPLICATE');
    expect(result.compensation?.status).toBe('failed');
    expect(result.compensation?.error?.message).toContain('unavailable');
  });
  // secretlint-disable-next-line

  it('waits for manual handling and supports confirmation-only ports', async () => {
    const waits: string[] = [];
    const completed = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'human.wait',
          params: { prompt: '请完成 U 盾验证' },
        },
      ]),
      {
        human: {
          confirm: async () => false,
          wait: async (request) => {
            waits.push(request.prompt);
            return true;
          },
        },
        // secretlint-disable-next-line
        logger,
      },
    );

    expect(completed.status).toBe('success');
    expect(waits).toEqual(['请完成 U 盾验证']);

    const fallback = await runWorkflow(
      workflow([{ id: 'n1', type: 'human.wait', params: { prompt: '请完成人脸识别' } }]),
      { human: { confirm: async () => true }, logger },
    );
    expect(fallback.status).toBe('success');

    const cancelled = await runWorkflow(
      workflow([{ id: 'n1', type: 'human.wait', params: { prompt: '请完成扫码' } }]),
      { human: { confirm: async () => false, wait: async () => false }, logger },
    );
    expect(cancelled.status).toBe('failed');
    expect(cancelled.error?.code).toBe('HUMAN_REQUIRED');
  });
  // secretlint-disable-next-line

  it('executes desktop, data and file nodes', async () => {
    const calls: string[] = [];
    const desktop: DesktopPort = {
      window: async (action, title) => {
        calls.push(`window:${action}:${title ?? ''}`);
      },
      open: async (path) => {
        calls.push(`desktop-open:${path}`);
      },
      click: async (target, window) => {
        calls.push(`desktop-click:${target}:${window ?? ''}`);
      },
      doubleClick: async (target, window) => {
        calls.push(`desktop-double-click:${target}:${window ?? ''}`);
      },
      rightClick: async (target, window) => {
        calls.push(`desktop-right-click:${target}:${window ?? ''}`);
      },
      scroll: async (target, window, delta) => {
        calls.push(`desktop-scroll:${target ?? ''}:${window ?? ''}:${delta}`);
      },
      drag: async (target, dx, dy, window) => {
        calls.push(`desktop-drag:${target}:${dx}:${dy}:${window ?? ''}`);
      },
      type: async (target, value, window) => {
        calls.push(`desktop-type:${target}:${value}:${window ?? ''}`);
      },
      keys: async (keys, window) => {
        calls.push(`desktop-keys:${keys}:${window ?? ''}`);
      },
      select: async (target, value, window) => {
        calls.push(`desktop-select:${target}:${value}:${window ?? ''}`);
      },
      setChecked: async (target, checked, window) => {
        calls.push(`desktop-toggle:${target}:${checked}:${window ?? ''}`);
      },
      setExpanded: async (target, expanded, window) => {
        calls.push(`desktop-tree:${target}:${expanded}:${window ?? ''}`);
      },
      waitGone: async (target, window, timeoutMs) => {
        calls.push(`desktop-wait-gone:${target}:${window ?? ''}:${timeoutMs ?? ''}`);
      },
      hover: async (target, window) => {
        calls.push(`desktop-hover:${target}:${window ?? ''}`);
      },
      readTable: async (target, window) => {
        calls.push(`desktop-read-table:${target}:${window ?? ''}`);
        return [['A-1', '100']];
      },
      screenshot: async (path, target, window, region) => {
        calls.push(`desktop-screenshot:${path}:${target ?? ''}:${window ?? ''}:${region ?? ''}`);
      },
      clearClipboard: async () => {
        calls.push('desktop-clipboard-clear');
      },
      listWindows: async () => {
        calls.push('desktop-list-windows');
        // secretlint-disable-next-line
        return [
          {
            title: '订单管理',
            control_type: 'Window',
            automation_id: '',
            class_name: 'Main',
            process_id: 10,
          },
          {
            title: '记事本',
            // secretlint-disable-next-line
            control_type: 'Window',
            automation_id: '',
            class_name: 'Notepad',
            process_id: 11,
          },
        ];
      },
      listControls: async (window, maxItems) => {
        calls.push(`desktop-list-controls:${window ?? ''}:${maxItems ?? ''}`);
        return [
          // secretlint-disable-next-line
          {
            control_type: 'Button',
            name: '保存',
            automation_id: 'saveButton',
            class_name: 'Button',
          },
        ];
      },
      waitWindow: async (title, timeoutMs, appeared, titleRe) => {
        calls.push(
          // secretlint-disable-next-line
          `desktop-wait-window:${title}:${timeoutMs ?? ''}:${appeared ?? ''}:${titleRe ?? ''}`,
        );
      },
      moveMouse: async (target, x, y, window) => {
        calls.push(`desktop-move-mouse:${target ?? ''}:${x ?? ''}:${y ?? ''}:${window ?? ''}`);
      },
      waitIdle: async (window, timeoutMs, stableMs) => {
        calls.push(`desktop-wait-idle:${window ?? ''}:${timeoutMs ?? ''}:${stableMs ?? ''}`);
      },
      fileDialog: async (path, mode, window) => {
        calls.push(`desktop-file-dialog:${path}:${mode ?? 'open'}:${window ?? ''}`);
      },
      startProcess: async (path, args) => {
        calls.push(`desktop-start-process:${path}:${args ?? ''}`);
        return 4321;
      },
      stopProcess: async (target) => {
        calls.push(`desktop-stop-process:${target}`);
        return 2;
      },
    };
    const data: DataPort = {
      readExcel: async (path) => {
        calls.push(`excel-read:${path}`);
        return [['A-1', '100']];
      },
      writeExcel: async (path, rows, sheet) => {
        calls.push(`excel-write:${path}:${sheet ?? ''}:${JSON.stringify(rows)}`);
      },
      appendExcel: async (path, rows, sheet) => {
        calls.push(`excel-append:${path}:${sheet ?? ''}:${JSON.stringify(rows)}`);
      },
      updateExcel: async (path, cell, value, sheet) => {
        calls.push(`excel-update:${path}:${sheet ?? ''}:${cell}:${String(value)}`);
      },
      filterExcel: async (path, columnIndex, value, sheet) => {
        calls.push(`excel-filter:${path}:${sheet ?? ''}:${columnIndex}:${String(value)}`);
        return [['B-2', '200']];
      },
      saveExcelAs: async (path, saveTo, overwrite) => {
        calls.push(`excel-save-as:${path}:${saveTo}:${overwrite ?? false}`);
      },
      readCsv: async () => [],
      writeCsv: async (path, rows, delimiter, encoding) => {
        calls.push(
          `csv-write:${path}:${delimiter ?? ''}:${encoding ?? ''}:${JSON.stringify(rows)}`,
        );
      },
      copyFile: async (source, target) => {
        calls.push(`copy:${source}:${target}`);
      },
      moveFile: async (source, target) => {
        calls.push(`move:${source}:${target}`);
      },
      renameFile: async (path, newName) => {
        calls.push(`rename:${path}:${newName}`);
      },
      archiveFile: async (path, archiveDir, rule) => {
        calls.push(`archive:${path}:${archiveDir}:${rule ?? ''}`);
      },
      deleteFile: async (path, recycle) => {
        calls.push(`delete:${path}:${recycle ?? true}`);
      },
      createDirectory: async (path) => {
        calls.push(`mkdir:${path}`);
      },
      listDirectory: async (path, pattern, maxEntries) => {
        calls.push(`list:${path}:${pattern ?? ''}:${maxEntries ?? ''}`);
        return [['a.txt', 'C:/tmp/a.txt', 'file', 1, '2026-12-07T00:00:00']];
      },
      fileInfo: async (path) => {
        calls.push(`info:${path}`);
        return {
          path,
          exists: true,
          isDirectory: false,
          size: 10,
          modified: '2026-12-07T00:00:00',
        };
      },
      readTextFile: async (path, encoding) => {
        calls.push(`read-text:${path}:${encoding ?? ''}`);
        return 'file text';
      },
      writeTextFile: async (path, text, append, encoding) => {
        calls.push(`write-text:${path}:${text}:${append ?? false}:${encoding ?? ''}`);
      },
      hashFile: async (path, algorithm) => {
        calls.push(`hash:${path}:${algorithm ?? ''}`);
        return 'hash-value';
      },
      zipPath: async (source, destination, overwrite) => {
        calls.push(`zip:${source}:${destination}:${overwrite ?? false}`);
      },
      unzipPath: async (path, destination, overwrite) => {
        calls.push(`unzip:${path}:${destination}:${overwrite ?? false}`);
      },
      revealFile: async (path) => {
        calls.push(`reveal:${path}`);
      },
      resolvePath: async (path, operation, other) => {
        calls.push(`path:${path}:${operation}:${other ?? ''}`);
        return 'C:/resolved';
      },
      httpRequest: async (options) => {
        calls.push(
          `http:${options.method}:${options.url}:${JSON.stringify(
            options.jsonBody ?? options.body ?? null,
          )}:${JSON.stringify(options.form ?? null)}:${JSON.stringify(
            options.cookies ?? null,
          )}:${options.username ?? ''}`,
        );
        return { status: 200, headers: {}, body: 'ok', json: { ok: true } };
      },
      sendEmail: async (options) => {
        calls.push(`email:${options.host}:${options.to.join(',')}:${options.subject}`);
      },
      waitForFile: async (options) => {
        calls.push(`waitForFile:${options.path}:${options.event}:${options.timeoutMs}`);
      },
      queryDatabase: async (options) => {
        calls.push(`db:${options.driver}:${options.database}:${options.query}`);
        return { columns: ['id'], rows: [['A-1']], affectedRows: 0 };
      },
      executeDatabase: async (options) => {
        calls.push(`db-execute:${options.driver}:${options.database}:${options.query}`);
        return { columns: [], rows: [], affectedRows: 1 };
      },
      sendIm: async (options) => {
        calls.push(`im:${options.provider ?? ''}:${options.webhook}:${options.message}`);
      },
      sftpUpload: async (options) => {
        calls.push(
          `sftp-upload:${options.connection}:${options.localPath}:${options.remotePath}:${
            options.overwrite ?? false
          }`,
        );
      },
      sftpDownload: async (options) => {
        calls.push(
          `sftp-download:${options.connection}:${options.remotePath}:${options.localPath}:${
            options.overwrite ?? false
          }`,
        );
      },
      sftpList: async (options) => {
        calls.push(
          `sftp-list:${options.connection}:${options.remotePath ?? '.'}:${
            options.pattern ?? ''
          }:${options.maxEntries ?? ''}`,
        );
        return [['report.xlsx', '/upload/report.xlsx', 'file', 10, '2026-12-08T00:00:00']];
      },
      sftpDelete: async (options) => {
        calls.push(
          `sftp-delete:${options.connection}:${options.remotePath}:${options.recursive ?? false}`,
        );
      },
      cloudUpload: async (options) => {
        calls.push(
          `cloud-upload:${options.connection}:${options.localPath}:${options.remotePath}:${
            options.overwrite ?? false
          }`,
        );
      },
      cloudDownload: async (options) => {
        calls.push(
          `cloud-download:${options.connection}:${options.remotePath}:${options.localPath}:${
            options.overwrite ?? false
          }`,
        );
      },
      cloudList: async (options) => {
        calls.push(
          `cloud-list:${options.connection}:${options.remotePath ?? ''}:${
            options.maxEntries ?? ''
          }`,
        );
        return [['report.xlsx', 'orders/report.xlsx', 'file', 10, '2026-12-08T00:00:00']];
      },
      cloudDelete: async (options) => {
        calls.push(
          `cloud-delete:${options.connection}:${options.remotePath}:${options.recursive ?? false}`,
        );
      },
      sendSms: async (options) => {
        calls.push(
          `sms:${options.connection}:${options.phoneNumbers.join(',')}:${options.signName}:${
            options.templateCode
          }:${JSON.stringify(options.templateParams ?? {})}`,
        );
        return { provider: 'aliyun', requestId: 'req-1', messageIds: ['m1'] };
      },
      sendVoice: async (options) => {
        calls.push(
          `voice:${options.connection}:${options.phoneNumbers.join(',')}:${
            options.templateCode
          }:${JSON.stringify(options.templateParams ?? {})}:${options.playTimes ?? ''}:${
            options.calledShowNumber ?? ''
          }`,
        );
        return { provider: 'aliyun', requestId: 'voice-req', messageIds: ['call-1'] };
      },
      ftpUpload: async (options) => {
        calls.push(
          `ftp-upload:${options.connection}:${options.localPath}:${options.remotePath}:${
            options.overwrite ?? false
          }`,
        );
      },
      ftpDownload: async (options) => {
        calls.push(
          `ftp-download:${options.connection}:${options.remotePath}:${options.localPath}:${
            options.overwrite ?? false
          }`,
        );
      },
      ftpList: async (options) => {
        calls.push(
          `ftp-list:${options.connection}:${options.remotePath ?? '.'}:${
            options.pattern ?? ''
          }:${options.maxEntries ?? ''}`,
        );
        return [['report.xlsx', '/upload/report.xlsx', 'file', 10, '2026-12-08T00:00:00']];
      },
      ftpDelete: async (options) => {
        calls.push(
          `ftp-delete:${options.connection}:${options.remotePath}:${options.recursive ?? false}`,
        );
      },
      xmlGet: async (options) => {
        calls.push(`xml:${options.source}:${options.path ?? ''}`);
        return '42';
      },
      createExcel: async (path, sheets) => {
        calls.push(`excel-create:${path}:${Object.keys(sheets).join(',')}`);
      },
      deleteExcelRows: async (path, sheet, startRow, count) => {
        calls.push(`excel-delete:${path}:${sheet}:${startRow}:${count}`);
      },
      sortExcel: async (path, sheet, columnIndex, descending, hasHeader) => {
        calls.push(
          `excel-sort:${path}:${sheet}:${columnIndex}:${descending ?? false}:${hasHeader ?? true}`,
        );
      },
      formatExcel: async (path, sheet, range, options) => {
        calls.push(
          `excel-format:${path}:${sheet}:${range}:${options.numberFormat ?? ''}:${
            options.bold ?? false
          }`,
        );
      },
      appendCsv: async (path, rows, delimiter, encoding) => {
        calls.push(`csv-append:${path}:${rows.length}:${delimiter ?? ''}:${encoding ?? ''}`);
      },
      readEmails: async (options) => {
        calls.push(
          // secretlint-disable-next-line
          `email-read:${options.connection}:${options.limit ?? 10}:${options.unreadOnly ?? false}`,
        );
        return [['1', 'from@example.com', '主题', '2026-12-08', '正文']];
      },
      generateQr: async (options) => {
        calls.push(
          `qr-generate:${options.text}:${options.path}:${options.size ?? ''}:${
            options.errorCorrection ?? ''
          }:${options.overwrite ?? false}`,
        );
      },
      decodeQr: async (options) => {
        calls.push(
          `qr-decode:${options.path}:${options.allowEmpty ?? false}:${options.maxResults ?? ''}`,
        );
        return [['QRCode', 'https://example.com/order/A-1', 10, 20, 100, 100]];
      },
    };

    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'mixed',
        name: 'mixed',
        nodes: [
          {
            id: 'n1',
            type: 'desktop.window',
            params: { action: 'focus', title: 'Notepad' },
          },
          {
            id: 'n2',
            type: 'desktop.click',
            params: { target: '保存', window: 'Notepad' },
          },
          {
            id: 'n3',
            type: 'desktop.type',
            params: { target: '文件名', value: 'report.txt', window: 'Notepad' },
          },
          {
            id: 'n4',
            type: 'data.excel.read',
            params: { path: 'orders.xlsx', output: 'orders' },
          },
          {
            id: 'n5',
            type: 'data.excel.write',
            params: { path: 'summary.xlsx', sheet: 'Summary', values: '{{orders}}' },
          },
          {
            id: 'n6',
            type: 'data.csv.write',
            params: { path: 'summary.csv', values: '{{orders}}', encoding: 'gbk' },
          },
          {
            id: 'n7',
            type: 'file.copy',
            params: { from: 'summary.xlsx', to: 'archive/summary.xlsx', overwrite: true },
          },
          {
            id: 'n8',
            type: 'data.excel.saveAs',
            params: { path: 'summary.xlsx', saveTo: 'archive/summary.xlsx', overwrite: true },
          },
          {
            id: 'n13',
            type: 'file.archive',
            params: { path: 'archive/summary.xlsx', archiveDir: 'archive', rule: 'byDate' },
          },
          {
            id: 'n14',
            type: 'desktop.keys',
            params: { keys: 'ctrl+s', window: 'Notepad' },
          },
          {
            id: 'n15',
            type: 'desktop.open',
            params: { path: 'C:\\Users\\Public\\Documents' },
          },
          {
            id: 'n16',
            type: 'desktop.doubleClick',
            params: { target: '视频文件', window: 'Explorer' },
          },
          {
            id: 'n17',
            type: 'desktop.rightClick',
            params: { target: '文件', window: 'Explorer' },
          },
          {
            id: 'n18',
            type: 'desktop.scroll',
            params: { target: '文件列表', window: 'Explorer', delta: -3 },
          },
          {
            id: 'n19',
            type: 'desktop.drag',
            params: { target: '文件', window: 'Explorer', dx: 100, dy: 20 },
          },
          {
            id: 'n20',
            type: 'data.excel.append',
            params: { path: 'append.xlsx', sheet: 'Orders', values: '{{orders}}' },
          },
          {
            id: 'n25',
            type: 'integration.http',
            params: {
              method: 'POST',
              url: 'https://api.example.com/orders',
              body: '{"order":"A-1"}',
              json: true,
              output: 'httpResponse',
            },
          },
          {
            id: 'n26',
            type: 'integration.email',
            params: {
              host: 'smtp.example.com',
              port: 587,
              from: 'bot@example.com',
              to: ['ops@example.com'],
              subject: 'done',
              body: 'orders done',
            },
          },
          {
            id: 'n27',
            type: 'integration.fileWatch',
            params: { path: 'C:/DingBanTongShi/ready.txt', event: 'changed', timeoutMs: 5000 },
          },
          {
            id: 'n28',
            type: 'integration.database',
            params: {
              driver: 'sqlite',
              database: 'data.db',
              query: 'select id from orders',
              output: 'dbRows',
            },
          },
          {
            id: 'n29',
            type: 'integration.im',
            params: {
              provider: 'feishu',
              webhook: 'https://open.feishu.cn/hook',
              message: 'done',
            },
          },
          {
            id: 'n30',
            type: 'desktop.select',
            params: { target: '账期', value: '本月', window: '订单' },
          },
          {
            id: 'n31',
            type: 'desktop.toggle',
            params: { target: '记住密码', checked: true, window: '登录' },
          },
          {
            id: 'n32',
            type: 'desktop.tree',
            params: { target: '订单', expanded: false, window: '管理' },
          },
          {
            id: 'n33',
            type: 'desktop.waitGone',
            params: { target: '加载中', window: '管理', timeoutMs: 3000 },
          },
          {
            id: 'n34',
            type: 'desktop.hover',
            params: { target: '更多', window: '管理' },
          },
          {
            id: 'n35',
            type: 'desktop.screenshot',
            params: { path: 'C:/DingBanTongShi/shot.png', target: '订单列表', window: '管理' },
          },
          {
            id: 'n36',
            type: 'desktop.readTable',
            params: { target: '订单列表', window: '管理', output: 'desktopRows' },
          },
          {
            id: 'n37',
            type: 'desktop.clipboard',
            params: { action: 'clear' },
          },
          {
            id: 'n38',
            type: 'desktop.window',
            params: { action: 'maximize', title: '管理' },
          },
          {
            id: 'n39',
            type: 'desktop.listWindows',
            params: {
              filter: '订单',
              className: 'Main',
              processId: 10,
              output: 'windows',
            },
          },
          {
            id: 'n40',
            type: 'desktop.waitIdle',
            params: { window: '管理', stableMs: 800, timeoutMs: 5000 },
          },
          {
            id: 'n41',
            type: 'desktop.fileDialog',
            params: { path: 'C:/DingBanTongShi/invoice.pdf', mode: 'save', window: '管理' },
          },
          {
            id: 'n42',
            type: 'desktop.process',
            params: { action: 'start', target: 'notepad.exe', output: 'processId' },
          },
          {
            id: 'n43',
            type: 'desktop.process',
            params: { action: 'stop', target: 'notepad' },
          },
          {
            id: 'n44',
            type: 'desktop.clickText',
            params: { text: '提交', window: '管理' },
          },
          {
            id: 'n45',
            type: 'desktop.listControls',
            params: { window: '管理', maxItems: 50, output: 'controls' },
          },
          {
            id: 'n46',
            type: 'desktop.waitWindow',
            params: { title: '导出完成', state: 'disappears', timeoutMs: 3000 },
          },
          {
            id: 'n47',
            type: 'desktop.moveMouse',
            params: { x: 800, y: 450 },
          },
          {
            id: 'n48',
            type: 'file.delete',
            params: { path: 'C:/temp/old.txt', recycle: true },
          },
          {
            id: 'n49',
            type: 'file.mkdir',
            params: { path: 'C:/temp/archive' },
          },
          {
            id: 'n50',
            type: 'file.list',
            params: { path: 'C:/temp', pattern: '*.txt', maxEntries: 50, output: 'files' },
          },
          {
            id: 'n51',
            type: 'file.info',
            params: { path: 'C:/temp/a.txt', output: 'fileInfo' },
          },
          {
            id: 'n52',
            type: 'file.readText',
            params: { path: 'C:/temp/a.txt', encoding: 'auto', output: 'text' },
          },
          {
            id: 'n53',
            type: 'file.writeText',
            params: { path: 'C:/temp/b.txt', text: 'hello', encoding: 'utf-8' },
          },
          {
            id: 'n54',
            type: 'file.hash',
            params: { path: 'C:/temp/a.txt', algorithm: 'sha256', output: 'hash' },
          },
          {
            id: 'n55',
            type: 'file.zip',
            params: { source: 'C:/temp', destination: 'C:/temp.zip', overwrite: true },
          },
          {
            id: 'n56',
            type: 'file.unzip',
            params: { path: 'C:/temp.zip', destination: 'C:/temp-unzip', overwrite: true },
          },
          {
            id: 'n57',
            type: 'file.reveal',
            params: { path: 'C:/temp/a.txt' },
          },
          {
            id: 'n58',
            type: 'file.path',
            params: {
              path: 'C:/temp/a.txt',
              operation: 'dirname',
              output: 'pathResult',
            },
          },
          {
            id: 'n59',
            type: 'integration.databaseExecute',
            params: {
              driver: 'sqlite',
              database: 'data.db',
              query: 'delete from orders where id = ?',
              params: ['A-1'],
              output: 'dbAffected',
            },
          },
          {
            id: 'n60',
            type: 'integration.sftpUpload',
            params: {
              connection: 'sftp://user:pass@host:22/upload',
              localPath: 'C:/temp/report.xlsx',
              remotePath: 'reports/report.xlsx',
              overwrite: true,
            },
          },
          {
            id: 'n61',
            type: 'integration.sftpDownload',
            params: {
              connection: 'sftp://user:pass@host:22/upload',
              remotePath: 'reports/report.xlsx',
              localPath: 'C:/temp/download/report.xlsx',
              overwrite: false,
            },
          },
          {
            id: 'n62',
            type: 'integration.sftpList',
            params: {
              connection: 'sftp://user:pass@host:22/upload',
              remotePath: 'reports',
              pattern: '*.xlsx',
              maxEntries: 50,
              output: 'remoteFiles',
            },
          },
          {
            id: 'n63',
            type: 'integration.sftpDelete',
            params: {
              connection: 'sftp://user:pass@host:22/upload',
              remotePath: 'reports/old.xlsx',
              recursive: false,
            },
          },
          {
            id: 'n64',
            type: 'integration.cloudUpload',
            params: {
              connection: 's3://access:secret@bucket/prefix?endpoint=https%3A%2F%2Fminio',
              localPath: 'C:/temp/report.xlsx',
              remotePath: 'orders/',
              overwrite: true,
            },
          },
          {
            id: 'n65',
            type: 'integration.cloudDownload',
            params: {
              // secretlint-disable-next-line
              connection: 'webdavs://user:pass@dav.example.com/base',
              remotePath: 'orders/report.xlsx',
              localPath: 'C:/temp/download/report.xlsx',
              overwrite: false,
            },
          },
          {
            id: 'n66',
            type: 'integration.cloudList',
            params: {
              connection: 's3://access:secret@bucket/prefix?endpoint=https%3A%2F%2Fminio',
              remotePath: 'orders',
              maxEntries: 50,
              output: 'cloudFiles',
            },
          },
          {
            id: 'n67',
            type: 'integration.cloudDelete',
            params: {
              // secretlint-disable-next-line
              connection: 'webdavs://user:pass@dav.example.com/base',
              remotePath: 'orders/old.xlsx',
              recursive: false,
            },
          },
          {
            id: 'n68',
            type: 'integration.sms',
            params: {
              connection: 'aliyun://access:secret@cn-hangzhou',
              phoneNumbers: ['13800138000', '13900139000'],
              signName: 'DingBanTongShi',
              templateCode: 'SMS_123456',
              templateParams: { code: '123456' },
              output: 'smsResult',
            },
          },
          {
            id: 'n69',
            type: 'data.qr.generate',
            params: {
              text: 'https://example.com/order/A-1',
              path: 'C:/temp/order.png',
              size: 512,
              errorCorrection: 'M',
              overwrite: true,
            },
          },
          {
            id: 'n70',
            type: 'data.qr.decode',
            params: {
              path: 'C:/temp/order.png',
              allowEmpty: false,
              maxResults: 50,
              output: 'qrCodes',
            },
          },
          {
            id: 'n71',
            type: 'integration.voice',
            params: {
              connection: 'aliyun://access:secret@cn-hangzhou',
              phoneNumbers: ['13800138000', '13900139000'],
              templateCode: 'TTS_123456',
              templateParams: { code: '123456' },
              playTimes: 2,
              calledShowNumber: '057100001111',
              output: 'voiceResult',
            },
          },
          {
            id: 'n72',
            type: 'integration.ftpUpload',
            params: {
              connection: 'ftp://user:pass@host:21/upload',
              localPath: 'C:/temp/report.xlsx',
              remotePath: 'reports/report.xlsx',
              overwrite: true,
            },
          },
          {
            id: 'n73',
            type: 'integration.ftpDownload',
            params: {
              connection: 'ftp://user:pass@host:21/upload',
              remotePath: 'reports/report.xlsx',
              localPath: 'C:/temp/download/report.xlsx',
              overwrite: false,
            },
          },
          {
            id: 'n74',
            type: 'integration.ftpList',
            params: {
              connection: 'ftp://user:pass@host:21/upload',
              remotePath: 'reports',
              pattern: '*.xlsx',
              maxEntries: 50,
              output: 'ftpFiles',
            },
          },
          {
            id: 'n75',
            type: 'integration.ftpDelete',
            params: {
              connection: 'ftp://user:pass@host:21/upload',
              remotePath: 'reports/old.xlsx',
              recursive: false,
            },
          },
          {
            id: 'n76',
            type: 'data.xmlGet',
            params: {
              source: '<root><id>42</id></root>',
              path: 'root/id',
              output: 'xmlValue',
            },
          },
          {
            id: 'n77',
            type: 'data.excel.create',
            params: {
              path: 'C:/temp/report.xlsx',
              sheets: { Orders: [['id'], ['A-1']], Summary: [['total'], [100]] },
            },
          },
          {
            id: 'n80',
            type: 'data.excel.format',
            params: {
              path: 'C:/temp/report.xlsx',
              sheet: 'Orders',
              range: 'A1:B1',
              numberFormat: '@',
              bold: true,
            },
          },
          {
            id: 'n81',
            type: 'data.csv.append',
            params: {
              path: 'C:/temp/report.csv',
              values: [['A-1', 100]],
              encoding: 'utf-8',
            },
          },
          {
            id: 'n85',
            type: 'integration.emailRead',
            params: {
              // secretlint-disable-next-line
              connection: 'imaps://user:pass@imap.example.com/INBOX',
              limit: 5,
              unreadOnly: true,
              output: 'emails',
            },
          },
          {
            id: 'n86',
            type: 'integration.http',
            params: {
              method: 'POST',
              url: 'https://api.example.com/form',
              form: { order: 'A-1' },
              cookies: { token: 'abc123' },
              username: 'user',
              password: 'pass',
            },
          },
        ],
        edges: [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
          { from: 'n4', to: 'n5' },
          { from: 'n5', to: 'n6' },
          { from: 'n6', to: 'n7' },
          { from: 'n7', to: 'n8' },
          { from: 'n8', to: 'n13' },
          { from: 'n13', to: 'n14' },
          { from: 'n14', to: 'n15' },
          { from: 'n15', to: 'n16' },
          { from: 'n16', to: 'n17' },
          { from: 'n17', to: 'n18' },
          { from: 'n18', to: 'n19' },
          { from: 'n19', to: 'n20' },
          { from: 'n20', to: 'n25' },
          { from: 'n25', to: 'n26' },
          { from: 'n26', to: 'n27' },
          { from: 'n27', to: 'n28' },
          { from: 'n28', to: 'n29' },
          { from: 'n29', to: 'n30' },
          { from: 'n30', to: 'n31' },
          { from: 'n31', to: 'n32' },
          { from: 'n32', to: 'n33' },
          { from: 'n33', to: 'n34' },
          { from: 'n34', to: 'n35' },
          { from: 'n35', to: 'n36' },
          { from: 'n36', to: 'n37' },
          { from: 'n37', to: 'n38' },
          { from: 'n38', to: 'n39' },
          { from: 'n39', to: 'n40' },
          { from: 'n40', to: 'n41' },
          { from: 'n41', to: 'n42' },
          { from: 'n42', to: 'n43' },
          { from: 'n43', to: 'n44' },
          { from: 'n44', to: 'n45' },
          { from: 'n45', to: 'n46' },
          { from: 'n46', to: 'n47' },
          { from: 'n47', to: 'n48' },
          { from: 'n48', to: 'n49' },
          { from: 'n49', to: 'n50' },
          { from: 'n50', to: 'n51' },
          { from: 'n51', to: 'n52' },
          { from: 'n52', to: 'n53' },
          { from: 'n53', to: 'n54' },
          { from: 'n54', to: 'n55' },
          { from: 'n55', to: 'n56' },
          { from: 'n56', to: 'n57' },
          { from: 'n57', to: 'n58' },
          { from: 'n58', to: 'n59' },
          { from: 'n59', to: 'n60' },
          { from: 'n60', to: 'n61' },
          { from: 'n61', to: 'n62' },
          { from: 'n62', to: 'n63' },
          { from: 'n63', to: 'n64' },
          { from: 'n64', to: 'n65' },
          { from: 'n65', to: 'n66' },
          { from: 'n66', to: 'n67' },
          { from: 'n67', to: 'n68' },
          { from: 'n68', to: 'n69' },
          { from: 'n69', to: 'n70' },
          { from: 'n70', to: 'n71' },
          { from: 'n71', to: 'n72' },
          { from: 'n72', to: 'n73' },
          { from: 'n73', to: 'n74' },
          { from: 'n74', to: 'n75' },
          { from: 'n75', to: 'n76' },
          { from: 'n76', to: 'n77' },
          { from: 'n77', to: 'n80' },
          { from: 'n80', to: 'n81' },
          { from: 'n81', to: 'n85' },
          { from: 'n85', to: 'n86' },
        ],
      },
      { desktop, data, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual([
      'window:focus:Notepad',
      'desktop-click:保存:Notepad',
      'desktop-type:文件名:report.txt:Notepad',
      'excel-read:orders.xlsx',
      'excel-write:summary.xlsx:Summary:[["A-1","100"]]',
      'csv-write:summary.csv::gbk:[["A-1","100"]]',
      'copy:summary.xlsx:archive/summary.xlsx',
      'excel-save-as:summary.xlsx:archive/summary.xlsx:true',
      'archive:archive/summary.xlsx:archive:byDate',
      'desktop-keys:ctrl+s:Notepad',
      'desktop-open:C:\\Users\\Public\\Documents',
      'desktop-double-click:视频文件:Explorer',
      'desktop-right-click:文件:Explorer',
      'desktop-scroll:文件列表:Explorer:-3',
      'desktop-drag:文件:100:20:Explorer',
      'excel-append:append.xlsx:Orders:[["A-1","100"]]',
      'http:POST:https://api.example.com/orders:{"order":"A-1"}:null:null:',
      'email:smtp.example.com:ops@example.com:done',
      'waitForFile:C:/DingBanTongShi/ready.txt:changed:5000',
      'db:sqlite:data.db:select id from orders',
      'im:feishu:https://open.feishu.cn/hook:done',
      'desktop-select:账期:本月:订单',
      'desktop-toggle:记住密码:true:登录',
      'desktop-tree:订单:false:管理',
      'desktop-wait-gone:加载中:管理:3000',
      'desktop-hover:更多:管理',
      'desktop-screenshot:C:/DingBanTongShi/shot.png:订单列表:管理:',
      'desktop-read-table:订单列表:管理',
      'desktop-clipboard-clear',
      'window:maximize:管理',
      'desktop-list-windows',
      'desktop-wait-idle:管理:5000:800',
      'desktop-file-dialog:C:/DingBanTongShi/invoice.pdf:save:管理',
      'desktop-start-process:notepad.exe:',
      'desktop-stop-process:notepad',
      'desktop-click:ocr=提交:管理',
      'desktop-list-controls:管理:50',
      'desktop-wait-window:导出完成:3000:false:',
      'desktop-move-mouse::800:450:',
      'delete:C:/temp/old.txt:true',
      'mkdir:C:/temp/archive',
      'list:C:/temp:*.txt:50',
      'info:C:/temp/a.txt',
      'read-text:C:/temp/a.txt:auto',
      'write-text:C:/temp/b.txt:hello:false:utf-8',
      'hash:C:/temp/a.txt:sha256',
      'zip:C:/temp:C:/temp.zip:true',
      'unzip:C:/temp.zip:C:/temp-unzip:true',
      'reveal:C:/temp/a.txt',
      'path:C:/temp/a.txt:dirname:',
      'db-execute:sqlite:data.db:delete from orders where id = ?',
      'sftp-upload:sftp://user:pass@host:22/upload:C:/temp/report.xlsx:reports/report.xlsx:true',
      'sftp-download:sftp://user:pass@host:22/upload:reports/report.xlsx:C:/temp/download/report.xlsx:false',
      'sftp-list:sftp://user:pass@host:22/upload:reports:*.xlsx:50',
      'sftp-delete:sftp://user:pass@host:22/upload:reports/old.xlsx:false',
      'cloud-upload:s3://access:secret@bucket/prefix?endpoint=https%3A%2F%2Fminio:C:/temp/report.xlsx:orders/:true',
      // secretlint-disable-next-line
      'cloud-download:webdavs://user:pass@dav.example.com/base:orders/report.xlsx:C:/temp/download/report.xlsx:false',
      'cloud-list:s3://access:secret@bucket/prefix?endpoint=https%3A%2F%2Fminio:orders:50',
      // secretlint-disable-next-line
      'cloud-delete:webdavs://user:pass@dav.example.com/base:orders/old.xlsx:false',
      'sms:aliyun://access:secret@cn-hangzhou:13800138000,13900139000:DingBanTongShi:SMS_123456:{"code":"123456"}',
      'qr-generate:https://example.com/order/A-1:C:/temp/order.png:512:M:true',
      'qr-decode:C:/temp/order.png:false:50',
      'voice:aliyun://access:secret@cn-hangzhou:13800138000,13900139000:TTS_123456:{"code":"123456"}:2:057100001111',
      'ftp-upload:ftp://user:pass@host:21/upload:C:/temp/report.xlsx:reports/report.xlsx:true',
      'ftp-download:ftp://user:pass@host:21/upload:reports/report.xlsx:C:/temp/download/report.xlsx:false',
      'ftp-list:ftp://user:pass@host:21/upload:reports:*.xlsx:50',
      'ftp-delete:ftp://user:pass@host:21/upload:reports/old.xlsx:false',
      'xml:<root><id>42</id></root>:root/id',
      'excel-create:C:/temp/report.xlsx:Orders,Summary',
      'excel-format:C:/temp/report.xlsx:Orders:A1:B1:@:true',
      'csv-append:C:/temp/report.csv:1::utf-8',
      // secretlint-disable-next-line
      'email-read:imaps://user:pass@imap.example.com/INBOX:5:true',
      'http:POST:https://api.example.com/form:null:{"order":"A-1"}:{"token":"abc123"}:user',
    ]);
    expect(result.variables.remoteFiles).toEqual([
      ['report.xlsx', '/upload/report.xlsx', 'file', 10, '2026-12-08T00:00:00'],
    ]);
    expect(result.variables.cloudFiles).toEqual([
      ['report.xlsx', 'orders/report.xlsx', 'file', 10, '2026-12-08T00:00:00'],
    ]);
    expect(result.variables.smsResult).toEqual({
      provider: 'aliyun',
      requestId: 'req-1',
      messageIds: ['m1'],
    });
    expect(result.variables.qrCodes).toEqual([
      ['QRCode', 'https://example.com/order/A-1', 10, 20, 100, 100],
    ]);
    expect(result.variables.qrCodesText).toBe('https://example.com/order/A-1');
    expect(result.variables.voiceResult).toEqual({
      provider: 'aliyun',
      requestId: 'voice-req',
      messageIds: ['call-1'],
    });
    expect(result.variables.ftpFiles).toEqual([
      ['report.xlsx', '/upload/report.xlsx', 'file', 10, '2026-12-08T00:00:00'],
    ]);
    expect(result.variables.xmlValue).toBe('42');
    expect(result.variables.emails).toEqual([
      ['1', 'from@example.com', '主题', '2026-12-08', '正文'],
    ]);
  });

  it('maps a locked Windows session to a business error', async () => {
    const desktop: DesktopPort = {
      window: async () => undefined,
      open: async () => undefined,
      click: async () => {
        throw new Error('session is locked or disconnected; unlock the computer and retry');
      },
      doubleClick: async () => undefined,
      rightClick: async () => undefined,
      scroll: async () => undefined,
      drag: async () => undefined,
      type: async () => undefined,
      keys: async () => undefined,
    };

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'desktop.click',
          params: { target: '保存' },
        },
      ]),
      { desktop, logger },
    );

    expect(result.status).toBe('failed');
    expect(result.error?.code).toBe('SESSION_LOCKED');
    expect(result.error?.businessMessage).toContain('解锁');
  });

  it('fails with an unsupported node type', async () => {
    const result = await runWorkflow(workflow([{ id: 'n1', type: 'logic.unknown', params: {} }]), {
      browser: createBrowser().browser,
      logger,
    });

    expect(result.status).toBe('failed');
    expect(result.error?.code).toBe('UNSUPPORTED_NODE');
  });

  it('runs a forEach body once per row and then continues', async () => {
    const { browser, calls } = createBrowser();
    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'foreach',
        name: 'foreach',
        variables: {
          orders: {
            type: 'table',
            value: [
              ['A-1', '100'],
              ['B-2', '200'],
            ],
          },
        },
        nodes: [
          {
            id: 'n1',
            type: 'logic.forEach',
            params: { items: '{{orders}}', itemVariable: 'row' },
            body: ['n2', 'n3'],
          },
          {
            id: 'n2',
            type: 'browser.type',
            params: { target: '#order', value: '{{row_1}}' },
          },
          {
            id: 'n3',
            type: 'browser.type',
            params: { target: '#amount', value: '{{row_2}}' },
          },
          {
            id: 'n4',
            type: 'browser.click',
            params: { target: '#done' },
          },
        ],
        edges: [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n1', to: 'n4' },
        ],
      },
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual([
      'type:#order:A-1',
      'type:#amount:100',
      'type:#order:B-2',
      'type:#amount:200',
      'click:#done',
    ]);
    expect(result.steps.map((step) => step.nodeId)).toEqual(['n1', 'n2', 'n3', 'n2', 'n3', 'n4']);
    expect(result.steps[0]?.status).toBe('success');
  });

  it('exposes item and index variables inside a forEach body', async () => {
    const { browser, calls } = createBrowser();

    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'foreach-index',
        name: 'foreach index',
        variables: { orders: { type: 'table', value: [['A'], ['B']] } },
        nodes: [
          {
            id: 'n1',
            type: 'logic.forEach',
            params: { items: '{{orders}}', itemVariable: 'row', indexVariable: 'rowNo' },
            body: ['n2'],
          },
          {
            id: 'n2',
            type: 'browser.type',
            params: { target: '#row', value: '{{rowNo}}:{{row_1}}' },
          },
        ],
      },
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual(['type:#row:1:A', 'type:#row:2:B']);
    expect(result.variables.row).toBeUndefined();
    expect(result.variables.rowNo).toBeUndefined();
  });

  it('supports nested loops and restores local variables', async () => {
    const { browser, calls } = createBrowser();

    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'nested-foreach',
        name: 'nested foreach',
        variables: {
          groups: {
            type: 'table',
            value: [
              ['G-1', ['a', 'b']],
              ['G-2', ['c']],
            ],
          },
        },
        nodes: [
          {
            id: 'n1',
            type: 'logic.forEach',
            params: { items: '{{groups}}', itemVariable: 'group' },
            body: ['n2', 'n3'],
          },
          {
            id: 'n2',
            type: 'browser.type',
            params: { target: '#group', value: '{{group_1}}' },
          },
          {
            id: 'n3',
            type: 'logic.forEach',
            params: { items: '{{group_2}}', itemVariable: 'leaf' },
            body: ['n4'],
          },
          {
            id: 'n4',
            type: 'browser.type',
            params: { target: '#leaf', value: '{{leaf}}' },
          },
        ],
        edges: [
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
        ],
      },
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual([
      'type:#group:G-1',
      'type:#leaf:a',
      'type:#leaf:b',
      'type:#group:G-2',
      'type:#leaf:c',
    ]);
    expect(result.variables.group).toBeUndefined();
    expect(result.variables.leaf).toBeUndefined();
  });

  it('rejects a forEach value that is not an array', async () => {
    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'foreach-invalid',
        name: 'foreach invalid',
        nodes: [
          {
            id: 'n1',
            type: 'logic.forEach',
            params: { items: 'not-a-table' },
            body: ['n2'],
          },
          { id: 'n2', type: 'logic.wait', params: { ms: 1 } },
        ],
      },
      { logger },
    );

    expect(result.status).toBe('failed');
    expect(result.error?.code).toBe('DATA_FORMAT_ERROR');
  });

  it('waits with the logic wait node', async () => {
    const started = Date.now();
    const result = await runWorkflow(
      workflow([{ id: 'n1', type: 'logic.wait', params: { ms: 20 } }]),
      { logger },
    );

    expect(result.status).toBe('success');
    expect(Date.now() - started).toBeGreaterThanOrEqual(15);
  });

  it('fails when a browser port is not configured', async () => {
    const result = await runWorkflow(
      workflow([{ id: 'n1', type: 'browser.open', params: { url: 'https://example.com' } }]),
      { logger },
    );

    expect(result.status).toBe('failed');
    expect(result.error?.code).toBe('BROWSER_NOT_AVAILABLE');
  });

  it('returns a failed result when a secret provider is missing', async () => {
    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'missing-secret',
        name: 'missing secret',
        variables: {
          password: { type: 'secretRef', value: 'bank-main' },
        },
        nodes: [{ id: 'n1', type: 'browser.open', params: { url: 'https://example.com' } }],
      },
      { browser: createBrowser().browser, logger },
    );

    expect(result.status).toBe('failed');
    expect(result.error?.code).toBe('SECRET_NOT_FOUND');
  });

  it('forwards bearer, API key and OAuth2 HTTP options to the data port', async () => {
    const captured: HttpRequestOptions[] = [];
    const data = {
      httpRequest: async (options: HttpRequestOptions) => {
        captured.push(options);
        return { status: 200, headers: {}, body: '{}', json: {} };
      },
    } as unknown as DataPort;

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'integration.http',
          params: {
            method: 'POST',
            url: 'https://api.example.com/orders',
            bearerToken: 'bearer-123',
            apiKey: 'key-123',
            apiKeyName: 'X-API-Key',
            apiKeyIn: 'query',
            oauth2: {
              tokenUrl: 'https://api.example.com/oauth/token',
              clientId: 'client',
              clientSecret: 'secret',
              scope: 'orders.read',
            },
          },
        },
      ]),
      { data, logger },
    );

    expect(result.status).toBe('success');
    expect(captured[0]).toMatchObject({
      bearerToken: 'bearer-123',
      apiKey: 'key-123',
      apiKeyName: 'X-API-Key',
      apiKeyIn: 'query',
      oauth2: {
        tokenUrl: 'https://api.example.com/oauth/token',
        clientId: 'client',
        clientSecret: 'secret',
        scope: 'orders.read',
      },
    });
  });

  it('applies an Excel template through the data port', async () => {
    const captured: unknown[] = [];
    const data = {
      applyExcelTemplate: async (...args: unknown[]) => {
        captured.push(args);
      },
    } as unknown as DataPort;

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'data.excel.template',
          params: {
            templatePath: 'C:/template.xlsx',
            templateSheet: 'Header',
            templateRange: 'A1:C1',
            path: 'C:/orders.xlsx',
            sheet: 'Orders',
            range: 'A1:C200',
            includeValues: false,
            copyLayout: true,
          },
        },
      ]),
      { data, logger },
    );

    expect(result.status).toBe('success');
    expect(captured[0]).toEqual([
      'C:/template.xlsx',
      'Header',
      'A1:C1',
      'C:/orders.xlsx',
      'Orders',
      'A1:C200',
      {
        includeValues: false,
        copyLayout: true,
        copyMerged: true,
        copyConditional: true,
      },
    ]);
  });

  it('clicks desktop coordinates directly for click and right-click', async () => {
    const calls: string[] = [];
    const desktop = {
      clickAt: async (x: number, y: number, button?: string) => {
        calls.push(`at:${x}:${y}:${button ?? 'left'}`);
      },
      click: async () => {
        calls.push('click');
      },
      rightClick: async () => {
        calls.push('rightClick');
      },
    } as unknown as DesktopPort;

    const result = await runWorkflow(
      workflow(
        [
          { id: 'n1', type: 'desktop.click', params: { target: '800,450' } },
          { id: 'n2', type: 'desktop.rightClick', params: { target: '10，20' } },
        ],
        [{ from: 'n1', to: 'n2' }],
      ),
      { desktop, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual(['at:800:450:left', 'at:10:20:right']);
  });

  it('reads browser attributes and refreshes the page', async () => {
    const calls: string[] = [];
    const { browser } = createBrowser({
      attribute: async (target, attribute) => {
        calls.push(`attribute:${target}:${attribute}`);
        return 'https://example.com/file.pdf';
      },
      refresh: async (timeoutMs) => {
        calls.push(`refresh:${timeoutMs ?? ''}`);
      },
    });

    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'browser.attribute',
            params: { target: '下载附件', attribute: 'href' },
          },
          { id: 'n2', type: 'browser.refresh', params: { timeoutMs: 5000 } },
        ],
        [{ from: 'n1', to: 'n2' }],
      ),
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.webAttribute).toBe('https://example.com/file.pdf');
    expect(calls).toEqual(['attribute:下载附件:href', 'refresh:5000']);
  });

  it('evaluates scripts, waits for responses, exports pages and asserts', async () => {
    const calls: string[] = [];
    const { browser } = createBrowser({
      evaluate: async (script) => {
        calls.push(`evaluate:${script}`);
        return { title: 'DingBanTongShi' };
      },
      waitForResponse: async (options) => {
        calls.push(`response:${options.url}:${options.status}`);
        return { status: 200, url: 'http://x/api/orders', headers: {}, body: '{"ok":true}' };
      },
      savePage: async (path, format, target) => {
        calls.push(`save:${path}:${format}:${target ?? ''}`);
        return path;
      },
      assert: async (target, options) => {
        calls.push(`assert:${target}:${options.kind}:${options.expected ?? ''}`);
      },
    });

    const result = await runWorkflow(
      workflow(
        [
          { id: 'n1', type: 'browser.evaluate', params: { script: 'document.title' } },
          { id: 'n2', type: 'browser.waitResponse', params: { url: '/api/orders', status: 200 } },
          {
            id: 'n3',
            type: 'browser.savePage',
            params: { path: 'C:/page.pdf', format: 'html', target: '#main' },
          },
          {
            id: 'n4',
            type: 'browser.assert',
            params: { target: '#rows tr', kind: 'count', expected: '2' },
          },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
        ],
      ),
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.evaluateResult).toBe('{"title":"DingBanTongShi"}');
    expect(result.variables.responseBody).toBe('{"ok":true}');
    expect(calls).toEqual([
      'evaluate:document.title',
      'response:/api/orders:200',
      'save:C:/page.pdf:html:#main',
      'assert:#rows tr:count:2',
    ]);
  });

  it('asserts desktop control state', async () => {
    const calls: string[] = [];
    const desktop = {
      assert: async (target: string, kind: string, expected?: string, window?: string) => {
        calls.push(`${target}:${kind}:${expected ?? ''}:${window ?? ''}`);
      },
    } as unknown as DesktopPort;

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'desktop.assert',
          params: { target: 'auto_id=okButton', kind: 'enabled', window: 'Main' },
        },
      ]),
      { desktop, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual(['auto_id=okButton:enabled::Main']);
  });

  it('passes process environment and working directory', async () => {
    const calls: string[] = [];
    const desktop = {
      startProcess: async (
        path: string,
        args?: string,
        env?: Record<string, string>,
        cwd?: string,
      ) => {
        calls.push(`${path}:${args ?? ''}:${JSON.stringify(env ?? {})}:${cwd ?? ''}`);
        return 99;
      },
    } as unknown as DesktopPort;

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'desktop.process',
          params: {
            action: 'start',
            target: 'app.exe',
            args: '--background',
            env: { DINGBANTONGSHI_TEST: '1' },
            cwd: 'C:/Apps',
          },
        },
      ]),
      { desktop, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual(['app.exe:--background:{"DINGBANTONGSHI_TEST":"1"}:C:/Apps']);
  });

  it('runs an external document tool and verifies its output', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const desktop = {
      runProcess: async (options: Record<string, unknown>) => {
        calls.push(options);
        return {
          pid: 321,
          exitCode: 0,
          timedOut: false,
          stdout: 'converted',
          stderr: '',
          outputPath: 'C:/out/order.pdf',
          outputExists: true,
          outputSize: 2048,
        };
      },
    } as unknown as DesktopPort;

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'desktop.process',
          params: {
            action: 'run',
            target: 'soffice.exe',
            args: '--headless --convert-to pdf --outdir C:/out C:/in/order.docx',
            expectPath: 'C:/out/order.pdf',
            failOnExit: true,
          },
        },
      ]),
      { desktop, logger },
    );

    expect(result.status).toBe('success');
    expect(calls[0]).toMatchObject({
      path: 'soffice.exe',
      expectPath: 'C:/out/order.pdf',
    });
    expect(result.variables.runResult).toMatchObject({
      exitCode: 0,
      outputExists: true,
      outputSize: 2048,
    });
  });

  it('converts documents through a preset external tool', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const desktop = {
      runProcess: async (options: Record<string, unknown>) => {
        calls.push(options);
        return {
          exitCode: 0,
          timedOut: false,
          outputExists: true,
          outputSize: 4096,
        };
      },
    } as unknown as DesktopPort;

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'file.convert',
          params: {
            tool: 'libreoffice',
            input: 'C:/docs/order.docx',
            format: 'pdf',
            outputDir: 'C:/out',
          },
        },
      ]),
      { desktop, logger },
    );

    expect(result.status).toBe('success');
    expect(calls[0]).toMatchObject({
      path: 'soffice',
      args: '--headless --convert-to pdf --outdir "C:/out" "C:/docs/order.docx"',
    });
    expect(String(calls[0]?.expectPath)).toContain('order.pdf');
    expect(result.variables.convertedFile).toMatchObject({
      tool: 'libreoffice',
      format: 'pdf',
      outputSize: 4096,
    });
  });

  it('supports custom conversion placeholders', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const desktop = {
      runProcess: async (options: Record<string, unknown>) => {
        calls.push(options);
        return { exitCode: 0, timedOut: false, outputExists: true, outputSize: 1 };
      },
    } as unknown as DesktopPort;

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'file.convert',
          params: {
            tool: 'custom',
            input: 'C:/docs/order.docx',
            format: 'pdf',
            executable: 'C:/Tools/convert.exe',
            extraArgs: '--in {input} --out {output}',
          },
        },
      ]),
      { desktop, logger },
    );

    expect(result.status).toBe('success');
    expect(calls[0]).toMatchObject({
      path: 'C:/Tools/convert.exe',
      args: `--in C:/docs/order.docx --out ${join('C:/docs', 'order.pdf')}`,
    });
  });

  it('fails when an external tool exits non-zero or misses its output', async () => {
    const desktop = {
      runProcess: async () => ({
        exitCode: 2,
        timedOut: false,
        stdout: '',
        stderr: 'converter crashed',
        outputExists: false,
      }),
    } as unknown as DesktopPort;

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'desktop.process',
          params: {
            action: 'run',
            target: 'soffice.exe',
            expectPath: 'C:/out/order.pdf',
          },
        },
      ]),
      { desktop, logger },
    );

    expect(result.status).toBe('failed');
    expect(result.error?.message).toContain('exited with code 2');
    expect(result.error?.message).toContain('converter crashed');

    const missingOutput = {
      runProcess: async () => ({
        exitCode: 0,
        timedOut: false,
        stdout: '',
        stderr: '',
        outputExists: false,
      }),
    } as unknown as DesktopPort;
    const missing = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'desktop.process',
          params: {
            action: 'run',
            target: 'soffice.exe',
            expectPath: 'C:/out/order.pdf',
          },
        },
      ]),
      { desktop: missingOutput, logger },
    );
    expect(missing.status).toBe('failed');
    expect(missing.error?.message).toContain('did not create expected output');
  });

  it('captures desktop failure screenshots and control trees', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dingbantongshi-desktop-evidence-'));
    try {
      let browserScreenshots = 0;
      const browser = {
        screenshot: async () => {
          browserScreenshots += 1;
        },
      } as unknown as BrowserPort;
      const desktop = {
        click: async () => {
          throw new Error('control not found');
        },
        screenshot: async () => undefined,
        listControls: async () => [{ name: 'OK', control_type: 'Button' }],
      } as unknown as DesktopPort;

      const result = await runWorkflow(
        workflow([{ id: 'n1', type: 'desktop.click', params: { target: 'auto_id=missing' } }]),
        { browser, desktop, logger, screenshotDir: directory },
      );

      expect(result.status).toBe('failed');
      expect(result.error?.code).toBe('DESKTOP_ELEMENT_NOT_FOUND');
      expect(result.error?.businessMessage).toContain('桌面');
      expect(browserScreenshots).toBe(0);
      const screenshot = result.steps[0]?.screenshot;
      expect(screenshot).toBeTruthy();
      expect(screenshot).toContain(directory);
      const controls = await readFile(
        String(screenshot).replace(/.png$/i, '.controls.json'),
        'utf8',
      );
      expect(JSON.parse(controls)).toEqual([{ name: 'OK', control_type: 'Button' }]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('dispatches mobile actions', async () => {
    const calls: string[] = [];
    const mobile = {
      launch: async (packageName: string) => {
        calls.push(`launch:${packageName}`);
      },
      stop: async (packageName: string) => {
        calls.push(`stop:${packageName}`);
      },
      tapOn: async (selector: string) => {
        calls.push(`tap:${selector}`);
      },
      swipe: async (x1: number, y1: number, x2: number, y2: number, duration?: number) => {
        calls.push(`swipe:${x1},${y1},${x2},${y2},${duration ?? ''}`);
      },
      input: async (text: string) => {
        calls.push(`input:${text}`);
      },
      key: async (key: string) => {
        calls.push(`key:${key}`);
      },
      waitText: async (text: string, timeout?: number) => {
        calls.push(`wait:${text}:${timeout ?? ''}`);
      },
      screenshot: async (path: string) => {
        calls.push(`shot:${path}`);
      },
    } as unknown as MobilePort;

    const result = await runWorkflow(
      workflow(
        [
          { id: 'n1', type: 'mobile.launch', params: { packageName: 'com.example.app' } },
          { id: 'n2', type: 'mobile.tap', params: { target: 'text=登录' } },
          {
            id: 'n3',
            type: 'mobile.swipe',
            params: { fromX: 1, fromY: 2, toX: 3, toY: 4, durationMs: 500 },
          },
          {
            id: 'n4',
            type: 'mobile.input',
            params: { target: 'text=输入框', text: 'hello' },
          },
          { id: 'n5', type: 'mobile.key', params: { key: 'back' } },
          { id: 'n6', type: 'mobile.waitText', params: { text: '成功', timeoutMs: 3000 } },
          { id: 'n7', type: 'mobile.screenshot', params: { path: 'C:/shot.png' } },
          { id: 'n8', type: 'mobile.stop', params: { packageName: 'com.example.app' } },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
          { from: 'n4', to: 'n5' },
          { from: 'n5', to: 'n6' },
          { from: 'n6', to: 'n7' },
          { from: 'n7', to: 'n8' },
        ],
      ),
      { mobile, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual([
      'launch:com.example.app',
      'tap:text=登录',
      'swipe:1,2,3,4,500',
      'tap:text=输入框',
      'input:hello',
      'key:back',
      'wait:成功:3000',
      'shot:C:/shot.png',
      'stop:com.example.app',
    ]);
  });

  it('accepts Android system permission dialogs', async () => {
    const calls: string[] = [];
    const mobile = {
      dumpUi: async () => [
        {
          text: '允许',
          contentDesc: '',
          resourceId: 'com.android.permissioncontroller:id/permission_allow_button',
          bounds: '[100,200][300,260]',
          package: 'com.android.permissioncontroller',
          enabled: true,
        },
      ],
      tapAt: async (x: number, y: number) => {
        calls.push(`tapAt:${x},${y}`);
      },
    } as unknown as MobilePort;

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'mobile.systemDialog',
          params: { action: 'accept', timeoutMs: 500 },
        },
      ]),
      { mobile, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual(['tapAt:200,230']);
  });

  it('captures mobile failure screenshots and UI trees', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dingbantongshi-mobile-evidence-'));
    try {
      const mobile = {
        launch: async () => {
          throw new Error('device offline');
        },
        screenshot: async () => undefined,
        dumpUi: async () => [{ text: 'Home', className: 'android.widget.TextView' }],
      } as unknown as MobilePort;

      const result = await runWorkflow(
        workflow([{ id: 'n1', type: 'mobile.launch', params: { packageName: 'com.example.app' } }]),
        { mobile, logger, screenshotDir: directory },
      );

      expect(result.status).toBe('failed');
      const screenshot = result.steps[0]?.screenshot;
      expect(screenshot).toBeTruthy();
      const uiTree = await readFile(String(screenshot).replace(/.png$/i, '.ui.json'), 'utf8');
      expect(JSON.parse(uiTree)).toEqual([{ text: 'Home', className: 'android.widget.TextView' }]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('reports mobile element misses without launching a browser', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dingbantongshi-mobile-element-'));
    try {
      let browserScreenshots = 0;
      const browser = {
        screenshot: async () => {
          browserScreenshots += 1;
        },
      } as unknown as BrowserPort;
      const mobile = {
        tapOn: async () => {
          throw new Error('element not found');
        },
        screenshot: async () => undefined,
        dumpUi: async () => [],
      } as unknown as MobilePort;

      const result = await runWorkflow(
        workflow([{ id: 'n1', type: 'mobile.tap', params: { target: 'text=登录' } }]),
        { browser, mobile, logger, screenshotDir: directory },
      );

      expect(result.status).toBe('failed');
      expect(result.error?.code).toBe('MOBILE_ELEMENT_NOT_FOUND');
      expect(result.error?.businessMessage).toContain('Android');
      expect(result.steps[0]?.screenshot).toContain('step-n1-');
      expect(browserScreenshots).toBe(0);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('dispatches mobile coordinate taps', async () => {
    const calls: string[] = [];
    const mobile = {
      tapAt: async (x: number, y: number) => {
        calls.push(`tapAt:${x},${y}`);
      },
    } as unknown as MobilePort;

    const result = await runWorkflow(
      workflow([{ id: 'n1', type: 'mobile.tapAt', params: { x: 540, y: 1200 } }]),
      { mobile, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual(['tapAt:540,1200']);
  });

  it('dispatches mobile device management and gestures with a device', async () => {
    const calls: string[] = [];
    const mobile = {
      launch: async (pkg: string, device?: string) => {
        calls.push(`launch:${pkg}:${device}`);
      },
      install: async (path: string, reinstall?: boolean, device?: string) => {
        calls.push(`install:${path}:${reinstall}:${device}`);
      },
      uninstall: async (pkg: string, device?: string) => {
        calls.push(`uninstall:${pkg}:${device}`);
      },
      clearApp: async (pkg: string, device?: string) => {
        calls.push(`clear:${pkg}:${device}`);
      },
      pushFile: async (local: string, remote: string, device?: string) => {
        calls.push(`push:${local}:${remote}:${device}`);
      },
      pullFile: async (remote: string, local: string, device?: string) => {
        calls.push(`pull:${remote}:${local}:${device}`);
      },
      longPressOn: async (target: string, duration?: number, device?: string) => {
        calls.push(`longPress:${target}:${duration}:${device}`);
      },
      doubleTapOn: async (target: string, device?: string) => {
        calls.push(`doubleTap:${target}:${device}`);
      },
      drag: async (x1: number, y1: number, x2: number, y2: number, duration?: number) => {
        calls.push(`drag:${x1},${y1},${x2},${y2},${duration}`);
      },
      scrollTo: async (target: string, direction?: string, max?: number) => {
        calls.push(`scrollTo:${target}:${direction}:${max}`);
      },
      screenRecord: async (seconds: number, path: string) => {
        calls.push(`record:${seconds}:${path}`);
      },
      notification: async (action: string) => {
        calls.push(`notification:${action}`);
      },
      longPress: async (x: number, y: number, duration?: number) => {
        calls.push(`longPressAt:${x},${y},${duration}`);
      },
      doubleTap: async (x: number, y: number) => {
        calls.push(`doubleTapAt:${x},${y}`);
      },
    } as unknown as MobilePort;
    const types: Array<[string, Record<string, unknown>]> = [
      ['mobile.launch', { packageName: 'com.example.app', device: 'emulator-5556' }],
      ['mobile.install', { apkPath: 'C:/demo.apk', reinstall: false, device: 'emulator-5556' }],
      ['mobile.uninstall', { packageName: 'com.old', device: 'emulator-5556' }],
      ['mobile.clearApp', { packageName: 'com.example.app', device: 'emulator-5556' }],
      [
        'mobile.pushFile',
        { localPath: 'C:/a.txt', remotePath: '/sdcard/a.txt', device: 'emulator-5556' },
      ],
      [
        'mobile.pullFile',
        { remotePath: '/sdcard/b.txt', localPath: 'C:/b.txt', device: 'emulator-5556' },
      ],
      ['mobile.longPress', { target: 'text=订单', durationMs: 900, device: 'emulator-5556' }],
      ['mobile.doubleTap', { target: 'text=图片', device: 'emulator-5556' }],
      ['mobile.drag', { fromX: 0, fromY: 0, toX: 10, toY: 20, durationMs: 600 }],
      ['mobile.scrollTo', { target: 'text=购买', direction: 'down', maxSwipes: 3 }],
      ['mobile.screenRecord', { seconds: 4, path: 'C:/record.mp4' }],
      ['mobile.notification', { action: 'close' }],
      ['mobile.longPressAt', { x: 540, y: 1200, durationMs: 700 }],
      ['mobile.doubleTapAt', { x: 540, y: 1200 }],
    ];
    const nodes = types.map(([type, params], index) => ({
      id: `n${index + 1}`,
      type,
      params,
    }));
    const edges = nodes.slice(1).map((node, index) => ({ from: `n${index + 1}`, to: node.id }));

    const result = await runWorkflow(workflow(nodes, edges), { mobile, logger });

    expect(result.status).toBe('success');
    expect(calls).toEqual([
      'launch:com.example.app:emulator-5556',
      'install:C:/demo.apk:false:emulator-5556',
      'uninstall:com.old:emulator-5556',
      'clear:com.example.app:emulator-5556',
      'push:C:/a.txt:/sdcard/a.txt:emulator-5556',
      'pull:/sdcard/b.txt:C:/b.txt:emulator-5556',
      'longPress:text=订单:900:emulator-5556',
      'doubleTap:text=图片:emulator-5556',
      'drag:0,0,10,20,600',
      'scrollTo:text=购买:down:3',
      'record:4:C:/record.mp4',
      'notification:close',
      'longPressAt:540,1200,700',
      'doubleTapAt:540,1200',
    ]);
  });

  it('launches a desktop app through the open port', async () => {
    const calls: string[] = [];
    const desktop = {
      open: async (path: string) => {
        calls.push(path);
      },
    } as unknown as DesktopPort;

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'desktop.launchApp',
          params: { path: 'C:/ProgramData/Microsoft/Windows/Start Menu/Programs/Notepad.lnk' },
        },
      ]),
      { desktop, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual(['C:/ProgramData/Microsoft/Windows/Start Menu/Programs/Notepad.lnk']);
  });

  it('waits for desktop images with a threshold', async () => {
    const calls: string[] = [];
    const desktop = {
      waitImage: async (
        template: string,
        state?: string,
        timeoutMs?: number,
        threshold?: number,
      ) => {
        calls.push(`image:${template}:${state}:${timeoutMs}:${threshold}`);
        return null;
      },
    } as unknown as DesktopPort;

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'desktop.waitImage',
          params: {
            template: 'C:/templates/saved.png',
            state: 'disappear',
            timeoutMs: 4000,
            threshold: 0.9,
          },
        },
      ]),
      { desktop, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual(['image:C:/templates/saved.png:disappear:4000:0.9']);
  });

  it('dispatches advanced mobile gestures and device data', async () => {
    const calls: string[] = [];
    const mobile = {
      open: async () => undefined,
      launch: async () => undefined,
      tapOn: async () => undefined,
      swipe: async () => undefined,
      input: async () => undefined,
      key: async () => undefined,
      pinch: async (x: number, y: number, scale?: number, duration?: number) => {
        calls.push(`pinch:${x},${y},${scale},${duration}`);
      },
      openUrl: async (url: string, pkg?: string) => {
        calls.push(`url:${url}:${pkg ?? ''}`);
      },
      shell: async (command: string) => {
        calls.push(`shell:${command}`);
        return 'Pixel';
      },
      currentApp: async () => ({ package: 'com.example.app', activity: 'MainActivity' }),
      notifications: async () => [{ package: 'com.example.app', title: 'Hi', text: 'Body' }],
      readClipboard: async () => 'clipboard text',
      writeClipboard: async (text: string) => {
        calls.push(`clipboard:${text}`);
      },
    } as unknown as MobilePort;
    const nodes = [
      { id: 'n1', type: 'mobile.pinch', params: { x: 540, y: 1200, scale: 2, durationMs: 300 } },
      {
        id: 'n2',
        type: 'mobile.openUrl',
        params: { url: 'https://example.com', packageName: 'com.example.app' },
      },
      {
        id: 'n3',
        type: 'mobile.shell',
        params: { command: 'getprop ro.product.model', output: 'model' },
      },
      { id: 'n4', type: 'mobile.currentApp', params: { output: 'app' } },
      { id: 'n5', type: 'mobile.notifications', params: { output: 'notes' } },
      { id: 'n6', type: 'mobile.clipboard', params: { action: 'read', output: 'clip' } },
      { id: 'n7', type: 'mobile.clipboard', params: { action: 'write', text: 'new clip' } },
    ];
    const edges = nodes.slice(1).map((node, index) => ({ from: `n${index + 1}`, to: node.id }));

    const result = await runWorkflow(workflow(nodes, edges), { mobile, logger });

    expect(result.status).toBe('success');
    expect(calls).toEqual([
      'pinch:540,1200,2,300',
      'url:https://example.com:com.example.app',
      'shell:getprop ro.product.model',
      'clipboard:new clip',
    ]);
    expect(result.variables.model).toBe('Pixel');
    expect(result.variables.app).toEqual({
      package: 'com.example.app',
      activity: 'MainActivity',
    });
    expect(result.variables.notes).toEqual([
      { package: 'com.example.app', title: 'Hi', text: 'Body' },
    ]);
    expect(result.variables.clip).toBe('clipboard text');
  });

  it('dispatches browser network and recording actions', async () => {
    const calls: string[] = [];
    const browser = {
      open: async () => undefined,
      click: async () => undefined,
      type: async () => undefined,
      select: async () => undefined,
      download: async () => '',
      upload: async () => undefined,
      readTable: async () => [],
      waitFor: async () => undefined,
      screenshot: async () => undefined,
      route: async (options: Record<string, unknown>) => {
        calls.push(`route:${JSON.stringify(options)}`);
      },
      exportHar: async (path: string) => {
        calls.push(`har:${path}`);
      },
      trace: async (action: string, path?: string) => {
        calls.push(`trace:${action}:${path ?? ''}`);
      },
      permissions: async (action: string, permissions: string[], origin?: string) => {
        calls.push(`permissions:${action}:${permissions.join('|')}:${origin ?? ''}`);
      },
      geolocation: async (latitude: number, longitude: number, accuracy?: number) => {
        calls.push(`geo:${latitude},${longitude},${accuracy}`);
      },
      waitWebSocket: async (options: Record<string, unknown>) => {
        calls.push(`ws:${options.url}:${options.direction}`);
        return { url: String(options.url), payload: 'hello' };
      },
    } as unknown as BrowserPort;
    const nodes = [
      {
        id: 'n1',
        type: 'browser.modifyRequest',
        params: {
          url: '**/api/orders*',
          method: 'POST',
          headers: '{"X-Token":"abc"}',
          body: '{"page":1}',
          priority: 10,
        },
      },
      { id: 'n2', type: 'browser.exportHar', params: { path: 'C:/network.har' } },
      { id: 'n3', type: 'browser.trace', params: { action: 'start' } },
      { id: 'n4', type: 'browser.trace', params: { action: 'stop', path: 'C:/trace.zip' } },
      {
        id: 'n5',
        type: 'browser.permissions',
        params: {
          action: 'grant',
          permissions: ['geolocation', 'notifications'],
          origin: 'https://example.com',
        },
      },
      {
        id: 'n6',
        type: 'browser.geolocation',
        params: { latitude: 31.2304, longitude: 121.4737, accuracy: 20 },
      },
      {
        id: 'n7',
        type: 'browser.waitWebSocket',
        params: { url: 'wss://example.com', direction: 'received', output: 'frame' },
      },
      { id: 'n8', type: 'browser.clientCert', params: { origin: 'https://example.com' } },
    ];
    const edges = nodes.slice(1).map((node, index) => ({ from: `n${index + 1}`, to: node.id }));

    const result = await runWorkflow(workflow(nodes, edges), { browser, logger });

    expect(result.status).toBe('success');
    expect(calls).toEqual([
      'route:{"url":"**/api/orders*","action":"modify","method":"POST","requestHeaders":{"X-Token":"abc"},"requestBody":"{\\"page\\":1}","priority":10}',
      'har:C:/network.har',
      'trace:start:',
      'trace:stop:C:/trace.zip',
      'permissions:grant:geolocation|notifications:https://example.com',
      'geo:31.2304,121.4737,20',
      'ws:wss://example.com:received',
    ]);
    expect(result.variables.frame).toEqual({ url: 'wss://example.com', payload: 'hello' });
  });

  it('reports workflow and step progress in real time', async () => {
    const events: RunProgressEvent[] = [];
    const { browser } = createBrowser();

    const result = await runWorkflow(
      workflow(
        [
          { id: 'n1', type: 'browser.open', params: { url: 'https://example.com' } },
          { id: 'n2', type: 'browser.click', params: { target: '登录' } },
        ],
        [{ from: 'n1', to: 'n2' }],
      ),
      { browser, logger, onProgress: (event) => events.push(event) },
    );

    expect(result.status).toBe('success');
    expect(events[0]).toMatchObject({ type: 'workflow-start', workflowId: 'test-workflow' });
    expect(events[1]).toMatchObject({ type: 'step-start', nodeId: 'n1', status: 'running' });
    expect(events[2]).toMatchObject({
      type: 'step-finish',
      nodeId: 'n1',
      status: 'success',
    });
    expect(events[3]).toMatchObject({ type: 'step-start', nodeId: 'n2', status: 'running' });
    expect(events[4]).toMatchObject({
      type: 'step-finish',
      nodeId: 'n2',
      status: 'success',
    });
  });

  it('reports sanitized variables after each step for live debugging', async () => {
    const events: RunProgressEvent[] = [];
    const result = await runWorkflow(
      {
        ...workflow([{ id: 'n1', type: 'logic.setVariable', params: { name: 'total', value: 3 } }]),
        variables: {
          password: { type: 'secretRef', value: 'vault-password' },
          username: { type: 'string', value: 'alice' },
        },
      },
      {
        logger,
        secrets: { get: () => 's3cret' },
        onProgress: (event) => events.push(event),
      },
    );

    expect(result.status).toBe('success');
    const started = events.find((event) => event.type === 'step-start' && event.nodeId === 'n1');
    expect(started?.variables).toMatchObject({
      password: '[REDACTED]',
      username: 'alice',
    });
    const finished = events.find((event) => event.type === 'step-finish');
    expect(finished?.variables).toMatchObject({
      password: '[REDACTED]',
      username: 'alice',
      total: 3,
    });
    expect(JSON.stringify(finished?.variables)).not.toContain('s3cret');
  });

  it('redacts secret variables in the result', async () => {
    const { browser } = createBrowser();

    const result = await runWorkflow(
      {
        schemaVersion: '0.1',
        workflowId: 'secrets',
        name: 'secrets',
        variables: {
          password: { type: 'secretRef', value: 'bank-main' },
        },
        nodes: [
          {
            id: 'n1',
            type: 'browser.type',
            params: { target: '#password', value: '{{password}}' },
          },
        ],
      },
      {
        browser,
        logger,
        secrets: { get: () => 'not-a-real-secret' },
      },
    );

    expect(result.status).toBe('success');
    expect(result.variables.password).toBe('[REDACTED]');
  });
});

describe('AI nodes', () => {
  it('stores chat and extract results in variables', async () => {
    const requests: Array<{
      prompt: string;
      json?: boolean;
      temperature?: number;
    }> = [];
    const ai: AiPort = {
      chat: async (request) => {
        requests.push({
          prompt: request.prompt,
          json: request.json,
          temperature: request.temperature,
        });
        return { text: request.json ? '{"orderNo":"A-1"}' : '订单摘要' };
      },
    };
    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'ai.chat',
            params: { prompt: '总结 {{orderNo}}', output: 'summary' },
          },
          {
            id: 'n2',
            type: 'ai.extract',
            params: {
              text: '订单 A-1',
              fields: '订单号, 金额',
              output: 'fields',
            },
          },
        ],
        [{ from: 'n1', to: 'n2' }],
      ),
      {
        ai,
        logger,
        initialVariables: { orderNo: 'A-1' },
      },
    );

    expect(result.status).toBe('success');
    expect(result.variables.summary).toBe('订单摘要');
    expect(result.variables.fields).toBe('{"orderNo":"A-1"}');
    expect(requests[0]?.prompt).toContain('A-1');
    expect(requests[1]?.json).toBe(true);
  });

  it('fails clearly when AI is not configured', async () => {
    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'ai.chat',
          params: { prompt: '你好', output: 'reply' },
        },
      ]),
      { logger },
    );

    expect(result.status).toBe('failed');
    expect(result.steps[0]?.error?.code).toBe('AI_NOT_AVAILABLE');
  });
});

describe('code nodes', () => {
  it('runs JavaScript with input and variables', async () => {
    const calls: Array<{ language: string; input: unknown; permissionProfile?: string }> = [];
    const script: ScriptPort = {
      run: async (request) => {
        calls.push({
          language: request.language,
          input: request.input,
          permissionProfile: request.permissionProfile,
        });
        return { result: { total: 5 } };
      },
    };
    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'code.javascript',
          params: {
            code: 'return { total: 5 }',
            input: '{"a":1}',
            output: 'codeResult',
          },
        },
      ]),
      { script, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.codeResult).toBe('{"total":5}');
    expect(calls).toEqual([
      { language: 'javascript', input: { a: 1 }, permissionProfile: 'standard' },
    ]);
  });

  it('withholds secret variables from standard code but passes them to trusted code', async () => {
    const standardVariables: unknown[] = [];
    const standard: ScriptPort = {
      run: async (request) => {
        standardVariables.push(request.variables);
        return { result: true };
      },
    };
    const secretWorkflow: Workflow = {
      ...workflow([{ id: 'n1', type: 'code.javascript', params: { code: 'return 1' } }]),
      variables: {
        apiKey: { type: 'secretRef', value: 'API_KEY' },
        visible: { type: 'string', value: 'ok' },
      },
    };
    const standardResult = await runWorkflow(secretWorkflow, {
      script: standard,
      secrets: { get: () => 'super-secret' },
      logger,
    });
    expect(standardResult.status).toBe('success');
    expect(standardVariables[0]).toEqual({ visible: 'ok' });

    const trustedVariables: unknown[] = [];
    const trusted: ScriptPort = {
      run: async (request) => {
        trustedVariables.push(request.variables);
        return { result: true };
      },
    };
    await runWorkflow(
      {
        ...secretWorkflow,
        nodes: [
          {
            id: 'n1',
            type: 'code.javascript',
            params: { code: 'return 1', permissionProfile: 'trusted' },
          },
        ],
      },
      { script: trusted, secrets: { get: () => 'super-secret' }, logger },
    );
    expect(trustedVariables[0]).toMatchObject({ apiKey: 'super-secret', visible: 'ok' });
  });

  it('runs plugin actions through the plugin port', async () => {
    const calls: Array<{ pluginId: string; actionId: string; input: unknown }> = [];
    const plugin = {
      invoke: async (request: { pluginId: string; actionId: string; input?: unknown }) => {
        calls.push({
          pluginId: request.pluginId,
          actionId: request.actionId,
          input: request.input,
        });
        return { echoed: request.input };
      },
    };
    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'code.pluginAction',
          params: {
            pluginId: 'acme.test-plugin',
            actionId: 'echo',
            input: '{"value":7}',
            output: 'pluginResult',
          },
        },
      ]),
      { plugin, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.pluginResult).toBe('{"echoed":{"value":7}}');
    expect(calls).toEqual([
      { pluginId: 'acme.test-plugin', actionId: 'echo', input: { value: 7 } },
    ]);

    const unavailable = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'code.pluginAction',
          params: { pluginId: 'acme.test-plugin', actionId: 'echo' },
        },
      ]),
      { logger },
    );
    expect(unavailable.steps[0]?.error?.code).toBe('PLUGIN_NOT_AVAILABLE');
  });

  it('runs connector operations through the connector port', async () => {
    const calls: Array<{
      connectorId: string;
      operationId: string;
      input?: unknown;
      timeoutMs?: number;
    }> = [];
    const connector = {
      invoke: async (request: {
        connectorId: string;
        operationId: string;
        input?: unknown;
        timeoutMs?: number;
      }) => {
        calls.push(request);
        return { status: 200, body: { items: [1, 2] }, pages: 1 };
      },
    };
    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'integration.connector',
          params: {
            connectorId: 'acme.crm',
            operationId: 'listContacts',
            input: '{"limit":2}',
            output: 'connectorResult',
            timeoutMs: 5000,
          },
        },
      ]),
      { connector, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.connectorResult).toBe(
      '{"status":200,"body":{"items":[1,2]},"pages":1}',
    );
    expect(calls).toEqual([
      {
        connectorId: 'acme.crm',
        operationId: 'listContacts',
        input: { limit: 2 },
        timeoutMs: 5000,
      },
    ]);

    const unavailable = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'integration.connector',
          params: { connectorId: 'acme.crm', operationId: 'listContacts' },
        },
      ]),
      { logger },
    );
    expect(unavailable.steps[0]?.error?.code).toBe('CONNECTOR_NOT_AVAILABLE');
  });

  it('runs PowerShell and reports a missing script port', async () => {
    const script: ScriptPort = {
      run: async () => ({ result: true }),
    };
    const success = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'code.powershell',
          params: { code: '$result = $true', output: 'ps' },
        },
      ]),
      { script, logger },
    );
    expect(success.variables.ps).toBe('true');

    const python = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'code.python',
          params: { code: 'return 1', output: 'py' },
        },
      ]),
      { script, logger },
    );
    expect(python.variables.py).toBe('true');

    const failure = await runWorkflow(
      workflow([{ id: 'n1', type: 'code.javascript', params: { code: 'return 1' } }]),
      { logger },
    );
    expect(failure.steps[0]?.error?.code).toBe('SCRIPT_NOT_AVAILABLE');
  });

  it('dispatches OCR recognition and image matching', async () => {
    const calls: string[] = [];
    const vision: VisionPort = {
      recognizeText: async (path) => {
        calls.push(`ocr:${path}`);
        return '提交成功';
      },
      matchImage: async (imagePath, templatePath, threshold) => {
        calls.push(`match:${imagePath}:${templatePath}:${threshold ?? ''}`);
        return templatePath.includes('missing')
          ? null
          : { x: 120, y: 80, score: 0.94, width: 40, height: 20 };
      },
    };

    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'ocr.recognizeText',
            params: { path: 'C:/shots/screen.png', output: 'text' },
          },
          {
            id: 'n2',
            type: 'ocr.matchImage',
            params: {
              imagePath: 'C:/shots/screen.png',
              templatePath: 'C:/templates/button.png',
              threshold: 0.9,
              output: 'hit',
            },
          },
          {
            id: 'n3',
            type: 'ocr.matchImage',
            params: {
              imagePath: 'C:/shots/screen.png',
              templatePath: 'C:/templates/missing.png',
            },
          },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
        ],
      ),
      { vision, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.text).toBe('提交成功');
    expect(result.variables.hit).toMatchObject({ found: true, x: 120, y: 80, score: 0.94 });
    expect(result.variables.imageMatch).toEqual({ found: false });
    expect(calls).toEqual([
      'ocr:C:/shots/screen.png',
      'match:C:/shots/screen.png:C:/templates/button.png:0.9',
      'match:C:/shots/screen.png:C:/templates/missing.png:0.85',
    ]);
  });

  it('extracts structured OCR fields', async () => {
    const vision: VisionPort = {
      recognizeText: async () => '',
      matchImage: async () => null,
      extractImageFields: async (path) => {
        expect(path).toBe('C:/shots/receipt.png');
        return { amount: '100.00', date: '2026-12-12', result: '成功' };
      },
    };

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'ocr.readFields',
          params: { path: 'C:/shots/receipt.png', output: 'fields' },
        },
      ]),
      { vision, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.fields).toEqual({
      amount: '100.00',
      date: '2026-12-12',
      result: '成功',
    });
  });

  it('reports a missing vision port', async () => {
    const result = await runWorkflow(
      workflow([{ id: 'n1', type: 'ocr.recognizeText', params: { path: 'C:/shot.png' } }]),
      { logger },
    );
    expect(result.steps[0]?.error?.code).toBe('OCR_NOT_AVAILABLE');
  });

  it('dispatches browser coordinate clicks', async () => {
    const calls: string[] = [];
    const { browser } = createBrowser({
      clickAt: async (x, y, button) => {
        calls.push(`clickAt:${x},${y}:${button ?? ''}`);
      },
    });

    const result = await runWorkflow(
      workflow(
        [
          { id: 'n1', type: 'browser.clickAt', params: { x: 320, y: 240 } },
          {
            id: 'n2',
            type: 'browser.clickAt',
            params: { x: 10, y: 20, button: 'right' },
          },
        ],
        [{ from: 'n1', to: 'n2' }],
      ),
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual(['clickAt:320,240:left', 'clickAt:10,20:right']);
  });

  it('dispatches mobile assertions, hierarchy, permissions and settings', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dingbantongshi-mobile-extra-'));
    const calls: string[] = [];
    const nodes = [
      {
        text: '登录',
        resourceId: 'com.example:id/login',
        contentDesc: '',
        className: 'android.widget.Button',
        bounds: '[0,0][100,50]',
        enabled: true,
        visible: true,
        checked: false,
      },
    ];
    const mobile = {
      assert: async (selector: string, kind?: string, expected?: string, timeoutMs?: number) => {
        calls.push(`assert:${selector}:${kind}:${expected ?? ''}:${timeoutMs ?? ''}`);
      },
      dumpUi: async () => nodes,
      permissions: async () => [{ name: 'android.permission.CAMERA', granted: true }],
      setPermission: async (action: string, pkg: string, permission: string) => {
        calls.push(`permission:${action}:${pkg}:${permission}`);
      },
      openSettings: async (page: string, pkg?: string) => {
        calls.push(`settings:${page}:${pkg ?? ''}`);
      },
    } as unknown as MobilePort;
    const hierarchyPath = join(directory, 'ui.json');

    try {
      const result = await runWorkflow(
        workflow(
          [
            {
              id: 'n1',
              type: 'mobile.assert',
              params: { target: 'text=登录', kind: 'visible', timeoutMs: 2000 },
            },
            {
              id: 'n2',
              type: 'mobile.hierarchy',
              params: { path: hierarchyPath, output: 'ui' },
            },
            {
              id: 'n3',
              type: 'mobile.permission',
              params: { action: 'list', packageName: 'com.example.app' },
            },
            {
              id: 'n4',
              type: 'mobile.permission',
              params: {
                action: 'grant',
                packageName: 'com.example.app',
                permission: 'android.permission.CAMERA',
              },
            },
            {
              id: 'n5',
              type: 'mobile.openSettings',
              params: { page: 'app', packageName: 'com.example.app' },
            },
          ],
          [
            { from: 'n1', to: 'n2' },
            { from: 'n2', to: 'n3' },
            { from: 'n3', to: 'n4' },
            { from: 'n4', to: 'n5' },
          ],
        ),
        { mobile, logger },
      );

      expect(result.status).toBe('success');
      expect(calls).toEqual([
        'assert:text=登录:visible::2000',
        'permission:grant:com.example.app:android.permission.CAMERA',
        'settings:app:com.example.app',
      ]);
      expect(result.variables.ui).toEqual(nodes);
      expect(result.variables.mobilePermissions).toEqual([
        { name: 'android.permission.CAMERA', granted: true },
      ]);
      expect(JSON.parse(await readFile(hierarchyPath, 'utf8'))).toEqual(nodes);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('asserts conditions and raises business errors', async () => {
    const passed = await runWorkflow(
      workflow([{ id: 'n1', type: 'logic.assert', params: { condition: '{{status}} == "ok"' } }]),
      { logger, initialVariables: { status: 'ok' } },
    );
    expect(passed.status).toBe('success');

    const failed = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'logic.assert',
          params: { condition: '{{status}} == "ok"', message: 'status is not ok' },
        },
      ]),
      { logger, initialVariables: { status: 'bad' } },
    );
    expect(failed.status).toBe('failed');
    expect(failed.error?.code).toBe('CONDITION_ERROR');
    expect(failed.error?.message).toBe('status is not ok');

    const thrown = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'logic.throw',
          params: { message: 'customer disabled', code: 'CUSTOMER_DISABLED' },
        },
      ]),
      { logger },
    );
    expect(thrown.status).toBe('failed');
    expect(thrown.error?.code).toBe('BUSINESS_ERROR');
    expect(thrown.error?.businessCode).toBe('CUSTOMER_DISABLED');
  });

  it('runs parallel subflows concurrently and collects results', async () => {
    let active = 0;
    let maxActive = 0;
    const script: ScriptPort = {
      run: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 60));
        active -= 1;
        return { result: true };
      },
    };
    const branchA = workflow([
      { id: 'a1', type: 'code.javascript', params: { code: 'return 1', output: 'a' } },
    ]);
    const branchB = workflow([
      { id: 'b1', type: 'code.javascript', params: { code: 'return 2', output: 'b' } },
    ]);

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'logic.parallel',
          params: { workflows: ['a', 'b'], output: 'branches' },
        },
      ]),
      { logger, script, subworkflows: { a: branchA, b: branchB } },
    );

    expect(result.status).toBe('success');
    expect(maxActive).toBe(2);
    const branches = result.variables.branches as Array<{ workflowId: string; status: string }>;
    expect(branches.map((branch) => branch.workflowId)).toEqual(['a', 'b']);
    expect(branches.every((branch) => branch.status === 'success')).toBe(true);
  });

  it('retries a subflow until it succeeds', async () => {
    let calls = 0;
    const script: ScriptPort = {
      run: async () => {
        calls += 1;
        if (calls < 3) throw new Error('transient failure');
        return { result: 'ok' };
      },
    };
    const child = workflow([
      { id: 'c1', type: 'code.javascript', params: { code: 'return 1', output: 'value' } },
    ]);

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'logic.retry',
          params: {
            workflowId: 'child',
            attempts: 3,
            delayMs: 0,
            outputs: ['value'],
          },
        },
      ]),
      { logger, script, subworkflows: { child } },
    );

    expect(result.status).toBe('success');
    expect(calls).toBe(3);
    expect(result.variables.value).toBe('"ok"');
  });

  it('processes JSON and arrays', async () => {
    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'logic.json',
            params: { text: '{"a":{"b":2}}', operation: 'get', path: 'a.b', output: 'got' },
          },
          {
            id: 'n2',
            type: 'logic.json',
            params: { text: '{"a":{"b":2}}', operation: 'keys', path: 'a', output: 'keys' },
          },
          {
            id: 'n3',
            type: 'logic.json',
            params: {
              text: '{"a":1}',
              operation: 'set',
              path: 'a',
              value: '5',
              output: 'changed',
            },
          },
          {
            id: 'n4',
            type: 'logic.json',
            params: { text: '{"a":1}', operation: 'has', path: 'a', output: 'has' },
          },
          {
            id: 'n5',
            type: 'logic.array',
            params: { value: '["a"]', operation: 'append', item: '"b"', output: 'appended' },
          },
          {
            id: 'n6',
            type: 'logic.array',
            params: {
              value: '["a","a","b"]',
              operation: 'distinct',
              output: 'unique',
            },
          },
          {
            id: 'n7',
            type: 'logic.array',
            params: { value: '[3,1,2]', operation: 'sort', output: 'sorted' },
          },
          {
            id: 'n8',
            type: 'logic.array',
            params: { value: '[1,2,3]', operation: 'sum', output: 'total' },
          },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
          { from: 'n4', to: 'n5' },
          { from: 'n5', to: 'n6' },
          { from: 'n6', to: 'n7' },
          { from: 'n7', to: 'n8' },
        ],
      ),
      { logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.got).toBe(2);
    expect(result.variables.keys).toEqual(['b']);
    expect(result.variables.changed).toEqual({ a: 5 });
    expect(result.variables.has).toBe(true);
    expect(result.variables.appended).toEqual(['a', 'b']);
    expect(result.variables.unique).toEqual(['a', 'b']);
    expect(result.variables.sorted).toEqual([1, 2, 3]);
    expect(result.variables.total).toBe(6);
  });

  it('waits for a condition and times out', async () => {
    const passed = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'logic.waitUntil',
          params: { condition: '{{ready}} == "yes"', timeoutMs: 200, intervalMs: 50 },
        },
      ]),
      { logger, initialVariables: { ready: 'yes' } },
    );
    expect(passed.status).toBe('success');

    const failed = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'logic.waitUntil',
          params: { condition: '{{ready}} == "yes"', timeoutMs: 100, intervalMs: 50 },
        },
      ]),
      { logger, initialVariables: { ready: 'no' } },
    );
    expect(failed.status).toBe('failed');
    expect(failed.error?.code).toBe('TIMEOUT');
  });

  it('searches files by name and content', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dingbantongshi-file-search-'));
    try {
      await mkdir(join(directory, 'nested'));
      await writeFile(join(directory, 'a.txt'), 'first line\nneedle here', 'utf8');
      await writeFile(join(directory, 'b.log'), 'needle but wrong extension', 'utf8');
      await writeFile(join(directory, 'nested', 'c.txt'), 'no keyword', 'utf8');

      const result = await runWorkflow(
        workflow([
          {
            id: 'n1',
            type: 'file.search',
            params: { path: directory, pattern: '*.txt', content: 'needle', output: 'files' },
          },
        ]),
        { logger },
      );

      expect(result.status).toBe('success');
      const files = result.variables.files as Array<{ name: string; path: string; size: number }>;
      expect(files).toHaveLength(1);
      expect(files[0]?.name).toBe('a.txt');
      expect(files[0]?.path).toBe(join(directory, 'a.txt'));
      expect(files[0]?.size).toBeGreaterThan(0);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('dispatches browser tab, console, clipboard, viewport and auth actions', async () => {
    const calls: string[] = [];
    const { browser } = createBrowser();
    browser.listPages = async () => [
      { index: 1, url: 'https://example.com', title: 'Example', active: true },
    ];
    browser.consoleLogs = async (options) => {
      calls.push(`logs:${options?.clear}:${(options?.types ?? []).join('|')}:${options?.limit}`);
      return [
        {
          type: 'error',
          text: 'boom',
          time: '2026-12-12T00:00:00.000Z',
          url: 'https://example.com',
        },
      ];
    };
    browser.readClipboard = async () => 'copied';
    browser.writeClipboard = async (text) => {
      calls.push(`clipboard:${text}`);
    };
    browser.setViewport = async (width, height) => {
      calls.push(`viewport:${width}x${height}`);
    };
    browser.setUserAgent = async (value) => {
      calls.push(`ua:${value}`);
    };
    browser.setHTTPAuth = async (username, password) => {
      calls.push(`auth:${username}:${password}`);
    };
    browser.clearHTTPAuth = async () => {
      calls.push('auth:clear');
    };

    const result = await runWorkflow(
      workflow(
        [
          { id: 'n1', type: 'browser.listTabs', params: { output: 'tabs' } },
          {
            id: 'n2',
            type: 'browser.consoleLogs',
            params: { types: 'error, warning', clear: true, limit: 50, output: 'logs' },
          },
          { id: 'n3', type: 'browser.clipboard', params: { action: 'read', output: 'clip' } },
          { id: 'n4', type: 'browser.clipboard', params: { action: 'write', text: 'hello' } },
          { id: 'n5', type: 'browser.viewport', params: { width: 390, height: 844 } },
          { id: 'n6', type: 'browser.userAgent', params: { value: 'DingBanTongShi/1.0' } },
          {
            id: 'n7',
            type: 'browser.httpAuth',
            params: { username: 'admin', password: 'secret' },
          },
          { id: 'n8', type: 'browser.httpAuth', params: { clear: true } },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
          { from: 'n4', to: 'n5' },
          { from: 'n5', to: 'n6' },
          { from: 'n6', to: 'n7' },
          { from: 'n7', to: 'n8' },
        ],
      ),
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.tabs).toEqual([
      { index: 1, url: 'https://example.com', title: 'Example', active: true },
    ]);
    expect(result.variables.logs).toHaveLength(1);
    expect(result.variables.clip).toBe('copied');
    expect(calls).toEqual([
      'logs:true:error|warning:50',
      'clipboard:hello',
      'viewport:390x844',
      'ua:DingBanTongShi/1.0',
      'auth:admin:secret',
      'auth:clear',
    ]);
  });

  it('moves desktop windows and waits for process exit', async () => {
    const calls: string[] = [];
    const desktop = {
      window: async (
        action: string,
        title?: string,
        options?: { x?: number; y?: number; width?: number; height?: number },
      ) => {
        calls.push(
          `window:${action}:${title ?? ''}:${options?.x ?? ''},${options?.y ?? ''},${
            options?.width ?? ''
          },${options?.height ?? ''}`,
        );
      },
      waitProcess: async (target: string, timeoutMs?: number) => {
        calls.push(`wait:${target}:${timeoutMs ?? ''}`);
        return { exited: true, exitCode: 3 };
      },
    } as unknown as DesktopPort;

    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'desktop.window',
            params: { action: 'move', title: 'Notepad', x: 100, y: 120 },
          },
          {
            id: 'n2',
            type: 'desktop.window',
            params: { action: 'resize', title: 'Notepad', width: 900, height: 600 },
          },
          {
            id: 'n3',
            type: 'desktop.process',
            params: { action: 'wait', target: '1234', timeoutMs: 5000, output: 'exit' },
          },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
        ],
      ),
      { desktop, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.exit).toEqual({ exited: true, exitCode: 3 });
    expect(calls).toEqual([
      'window:move:Notepad:100,120,,',
      'window:resize:Notepad:,,900,600',
      'wait:1234:5000',
    ]);
  });

  it('dispatches mobile notifications, emulators and WebView debugging', async () => {
    const calls: string[] = [];
    const mobile = {
      tapNotification: async (text?: string, close?: boolean, timeoutMs?: number) => {
        calls.push(`notification:${text}:${close}:${timeoutMs}`);
        return { text: 'Order done', x: 200, y: 300 };
      },
      listEmulators: async () => ({
        avds: ['DingBanTongShi_Phone'],
        devices: [{ serial: 'emulator-5554', state: 'device' }],
      }),
      startEmulator: async (avd: string, options?: { noWindow?: boolean }) => {
        calls.push(`start:${avd}:${options?.noWindow}`);
        return { avd, pid: 4242 };
      },
      stopEmulator: async (serial?: string) => {
        calls.push(`stop:${serial}`);
      },
      webviewDebug: async (port?: number, packageName?: string) => {
        calls.push(`webview:${port}:${packageName}`);
        return { socket: 'webview_devtools_remote_1', port: port ?? 9222, url: 'x' };
      },
      webviewEval: async (
        port: number,
        packageName: string | undefined,
        action: string,
        target: string,
      ) => {
        calls.push(`webview-eval:${port}:${packageName}:${action}:${target}`);
        return { action, value: true, pageTitle: 'Orders' };
      },
    } as unknown as MobilePort;

    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'mobile.notificationClick',
            params: { text: 'Order', close: true, timeoutMs: 3000, output: 'tapped' },
          },
          {
            id: 'n2',
            type: 'mobile.emulator',
            params: { action: 'list', output: 'emulators' },
          },
          {
            id: 'n3',
            type: 'mobile.emulator',
            params: {
              action: 'start',
              avd: 'DingBanTongShi_Phone',
              noWindow: true,
              output: 'emulator',
            },
          },
          {
            id: 'n4',
            type: 'mobile.emulator',
            params: { action: 'stop', serial: 'emulator-5554' },
          },
          {
            id: 'n5',
            type: 'mobile.webviewDebug',
            params: { port: 9333, packageName: 'com.example.app', output: 'debug' },
          },
          {
            id: 'n6',
            type: 'mobile.webviewDebug',
            params: {
              port: 9333,
              packageName: 'com.example.app',
              action: 'click',
              target: '#submit',
              output: 'webviewResult',
            },
          },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
          { from: 'n4', to: 'n5' },
          { from: 'n5', to: 'n6' },
        ],
      ),
      { mobile, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.tapped).toEqual({ text: 'Order done', x: 200, y: 300 });
    expect(result.variables.emulators).toEqual({
      avds: ['DingBanTongShi_Phone'],
      devices: [{ serial: 'emulator-5554', state: 'device' }],
    });
    expect(result.variables.emulator).toEqual({ avd: 'DingBanTongShi_Phone', pid: 4242 });
    expect(result.variables.debug).toEqual({
      socket: 'webview_devtools_remote_1',
      port: 9333,
      url: 'x',
    });
    expect(result.variables.webviewResult).toEqual({
      action: 'click',
      value: true,
      pageTitle: 'Orders',
    });
    expect(calls).toEqual([
      'notification:Order:true:3000',
      'start:DingBanTongShi_Phone:true',
      'stop:emulator-5554',
      'webview:9333:com.example.app',
      'webview-eval:9333:com.example.app:click:#submit',
    ]);
  });

  it('runs SSH, database transactions and waits for webhooks', async () => {
    const data = {
      sshExec: async (options: { connection: string; command: string; timeoutMs?: number }) => {
        expect(options).toEqual({
          connection: 'ssh://user:pass@127.0.0.1:22',
          command: 'uptime',
          timeoutMs: 5000,
        });
        return { exitCode: 0, stdout: 'up 1 day', stderr: '' };
      },
      databaseTransaction: async (options: {
        database: string;
        statements: Array<{ query: string }>;
      }) => {
        expect(options.database).toBe('C:/data.db');
        expect(options.statements).toEqual([
          { query: 'UPDATE a SET x=1' },
          { query: 'INSERT INTO b VALUES (1)' },
        ]);
        return {
          results: [
            { columns: [], rows: [], affectedRows: 1 },
            { columns: [], rows: [], affectedRows: 1 },
          ],
          affectedRows: 2,
        };
      },
    } as unknown as DataPort;
    const port = 18999;

    const pending = runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'integration.ssh',
            params: {
              connection: 'ssh://user:pass@127.0.0.1:22',
              command: 'uptime',
              timeoutMs: 5000,
            },
          },
          {
            id: 'n2',
            type: 'integration.databaseTransaction',
            params: {
              driver: 'sqlite',
              database: 'C:/data.db',
              statements: [{ query: 'UPDATE a SET x=1' }, { query: 'INSERT INTO b VALUES (1)' }],
              output: 'tx',
            },
          },
          {
            id: 'n3',
            type: 'integration.webhookWait',
            params: {
              port,
              path: '/hook',
              method: 'POST',
              timeoutMs: 5000,
              responseStatus: 202,
              output: 'hook',
            },
          },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
        ],
      ),
      { data, logger },
    );

    await new Promise((resolve) => setTimeout(resolve, 200));
    const response = await fetch(`http://127.0.0.1:${port}/hook?source=test`, {
      method: 'POST',
      headers: { 'x-test': 'yes' },
      body: 'payload',
    });
    expect(response.status).toBe(202);

    const result = await pending;
    expect(result.status).toBe('success');
    expect(result.variables.sshResult).toEqual({
      exitCode: 0,
      stdout: 'up 1 day',
      stderr: '',
    });
    expect(result.variables.tx).toEqual({
      results: [
        { columns: [], rows: [], affectedRows: 1 },
        { columns: [], rows: [], affectedRows: 1 },
      ],
      affectedRows: 2,
    });
    expect(result.variables.hook).toMatchObject({
      method: 'POST',
      path: '/hook',
      query: { source: 'test' },
      body: 'payload',
    });
  });

  it('rejects unsupported message queue actions', async () => {
    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'integration.mq',
          params: {
            protocol: 'amqp',
            action: 'listen',
            url: 'amqp://127.0.0.1:5672',
            topic: 'orders',
          },
        },
      ]),
      { logger },
    );
    expect(result.status).toBe('failed');
    expect(result.error?.code).toBe('PARAMETER_MISSING');
  });

  it('lists apps, reads app info and controls the device', async () => {
    const calls: string[] = [];
    const mobile = {
      listApps: async (includeSystem?: boolean) => {
        calls.push(`apps:${includeSystem}`);
        return [{ package: 'com.example.app', label: 'Example' }];
      },
      appInfo: async (packageName: string) => {
        calls.push(`info:${packageName}`);
        return { package: packageName, versionName: '1.2.3', versionCode: 123 };
      },
      startActivity: async (options: Record<string, unknown>) => {
        calls.push(`activity:${String(options.component)}:${String(options.action)}`);
      },
      rotate: async (rotation: number) => {
        calls.push(`rotate:${rotation}`);
      },
      deviceState: async () => {
        calls.push('state');
        return { batteryLevel: 88, charging: true, locked: false };
      },
    } as unknown as MobilePort;

    const result = await runWorkflow(
      workflow(
        [
          { id: 'n1', type: 'mobile.appList', params: { output: 'apps' } },
          {
            id: 'n2',
            type: 'mobile.appInfo',
            params: { packageName: 'com.example.app', output: 'info' },
          },
          {
            id: 'n3',
            type: 'mobile.startActivity',
            params: {
              action: 'android.intent.action.VIEW',
              component: 'com.example.app/.MainActivity',
              data: 'https://example.com',
              extras: { order: 'A-1' },
            },
          },
          { id: 'n4', type: 'mobile.rotate', params: { rotation: 1 } },
          { id: 'n5', type: 'mobile.deviceState', params: { output: 'state' } },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
          { from: 'n4', to: 'n5' },
        ],
      ),
      { mobile, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.apps).toEqual([{ package: 'com.example.app', label: 'Example' }]);
    expect(result.variables.info).toEqual({
      package: 'com.example.app',
      versionName: '1.2.3',
      versionCode: 123,
    });
    expect(result.variables.state).toEqual({ batteryLevel: 88, charging: true, locked: false });
    expect(calls).toEqual([
      'apps:false',
      'info:com.example.app',
      'activity:com.example.app/.MainActivity:android.intent.action.VIEW',
      'rotate:1',
      'state',
    ]);
  });

  it('controls mobile network, brightness and screen', async () => {
    const calls: string[] = [];
    const mobile = {
      network: async (action: string) => {
        calls.push(`network:${action}`);
        return { wifi: true, mobileData: false, airplaneMode: false };
      },
      brightness: async (action: string, value?: number) => {
        calls.push(`brightness:${action}:${value ?? ''}`);
        return { brightness: value ?? 128, auto: action === 'auto' };
      },
      screen: async (action: string) => {
        calls.push(`screen:${action}`);
        return { screen: 'awake', locked: false };
      },
    } as unknown as MobilePort;

    const result = await runWorkflow(
      workflow(
        [
          { id: 'n1', type: 'mobile.network', params: { action: 'status', output: 'net' } },
          {
            id: 'n2',
            type: 'mobile.brightness',
            params: { action: 'set', value: 90, output: 'light' },
          },
          {
            id: 'n3',
            type: 'mobile.screen',
            params: { action: 'unlock', output: 'screen' },
          },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
        ],
      ),
      { mobile, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.net).toEqual({
      wifi: true,
      mobileData: false,
      airplaneMode: false,
    });
    expect(result.variables.light).toEqual({ brightness: 90, auto: false });
    expect(result.variables.screen).toEqual({ screen: 'awake', locked: false });
    expect(calls).toEqual(['network:status', 'brightness:set:90', 'screen:unlock']);
  });

  it('reads desktop screen and window info and lists processes', async () => {
    const calls: string[] = [];
    const desktop = {
      clickAt: async (x: number, y: number, button?: string) => {
        calls.push(`click:${x},${y},${button}`);
      },
      screenInfo: async () => {
        calls.push('screen');
        return { dpi: 96, virtual_screen: { width: 1920, height: 1080 } };
      },
      windowInfo: async (window: string) => {
        calls.push(`window:${window}`);
        return { title: window, width: 800, process_id: 123 };
      },
      listProcesses: async (filter?: string, maxItems?: number) => {
        calls.push(`processes:${filter}:${maxItems}`);
        return [{ pid: 1, name: 'notepad.exe' }];
      },
    } as unknown as DesktopPort;

    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'desktop.clickAt',
            params: { x: 320, y: 240, button: 'right' },
          },
          {
            id: 'n2',
            type: 'desktop.screenInfo',
            params: { output: 'screen' },
          },
          {
            id: 'n3',
            type: 'desktop.windowInfo',
            params: { window: 'Notepad', output: 'win' },
          },
          {
            id: 'n4',
            type: 'desktop.process',
            params: { action: 'list', filter: 'note', maxItems: 10, output: 'procs' },
          },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
        ],
      ),
      { desktop, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.screen).toEqual({
      dpi: 96,
      virtual_screen: { width: 1920, height: 1080 },
    });
    expect(result.variables.win).toEqual({ title: 'Notepad', width: 800, process_id: 123 });
    expect(result.variables.procs).toEqual([{ pid: 1, name: 'notepad.exe' }]);
    expect(calls).toEqual(['click:320,240,right', 'screen', 'window:Notepad', 'processes:note:10']);
  });

  it('lists and clicks desktop tray icons', async () => {
    const calls: string[] = [];
    const icons = [{ name: 'WeChat', x: 10, y: 20, width: 24, height: 24 }];
    const desktop = {
      trayIcons: async () => icons,
      clickTray: async (name: string) => {
        calls.push(`click:${name}`);
        return icons[0];
      },
    } as unknown as DesktopPort;

    const result = await runWorkflow(
      workflow(
        [
          { id: 'n1', type: 'desktop.tray', params: { action: 'list', output: 'icons' } },
          {
            id: 'n2',
            type: 'desktop.tray',
            params: { action: 'click', name: 'WeChat', output: 'clicked' },
          },
        ],
        [{ from: 'n1', to: 'n2' }],
      ),
      { desktop, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.icons).toEqual(icons);
    expect(result.variables.clicked).toEqual(icons[0]);
    expect(calls).toEqual(['click:WeChat']);
  });

  it('reads browser performance, accessibility and waits for functions', async () => {
    const calls: string[] = [];
    const { browser } = createBrowser();
    browser.performance = async () => {
      calls.push('performance');
      return { domNodes: 42, resources: { count: 3 } };
    };
    browser.accessibilitySnapshot = async (root) => {
      calls.push(`accessibility:${root ?? ''}`);
      return '- button "Submit"';
    };
    browser.waitForFunction = async (expression, timeoutMs, pollingMs) => {
      calls.push(`wait:${expression}:${timeoutMs}:${pollingMs}`);
      return true;
    };

    const result = await runWorkflow(
      workflow(
        [
          { id: 'n1', type: 'browser.performance', params: { output: 'perf' } },
          {
            id: 'n2',
            type: 'browser.accessibility',
            params: { root: '#app', output: 'ax' },
          },
          {
            id: 'n3',
            type: 'browser.waitForFunction',
            params: {
              script: 'document.readyState === "complete"',
              timeoutMs: 5000,
              pollingMs: 100,
              output: 'waited',
            },
          },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
        ],
      ),
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.perf).toEqual({ domNodes: 42, resources: { count: 3 } });
    expect(result.variables.ax).toBe('- button "Submit"');
    expect(result.variables.waited).toBe('true');
    expect(calls).toEqual([
      'performance',
      'accessibility:#app',
      'wait:document.readyState === "complete":5000:100',
    ]);
  });

  it('controls the native browser window', async () => {
    const calls: string[] = [];
    const { browser } = createBrowser();
    browser.windowControl = async (action, options) => {
      calls.push(`window:${action}:${options?.x ?? ''},${options?.y ?? ''}`);
      return action === 'info'
        ? { title: 'Example', process_id: 123, width: 1280, height: 800 }
        : undefined;
    };

    const result = await runWorkflow(
      workflow(
        [
          { id: 'n1', type: 'browser.window', params: { action: 'info', output: 'win' } },
          {
            id: 'n2',
            type: 'browser.window',
            params: { action: 'move', x: 100, y: 120 },
          },
          {
            id: 'n3',
            type: 'browser.window',
            params: { action: 'maximize' },
          },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
        ],
      ),
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.win).toEqual({
      title: 'Example',
      process_id: 123,
      width: 1280,
      height: 800,
    });
    expect(calls).toEqual(['window:info:,', 'window:move:100,120', 'window:maximize:,']);
  });

  it('dispatches desktop system actions', async () => {
    const calls: string[] = [];
    const desktop = {
      systemAction: async (action: string, times?: number) => {
        calls.push(`${action}:${times ?? ''}`);
      },
    } as unknown as DesktopPort;

    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'desktop.system',
            params: { action: 'volumeUp', times: 3 },
          },
          { id: 'n2', type: 'desktop.system', params: { action: 'lock' } },
        ],
        [{ from: 'n1', to: 'n2' }],
      ),
      { desktop, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual(['volumeUp:3', 'lock:1']);
  });

  it('dispatches phone, network info, performance, notifications and wireless', async () => {
    const calls: string[] = [];
    const mobile = {
      phone: async (action: string, number: string, text?: string) => {
        calls.push(`phone:${action}:${number}:${text ?? ''}`);
      },
      networkInfo: async () => {
        calls.push('networkInfo');
        return { ip: '192.168.1.20', ssid: 'DingBanTongShi-WiFi' };
      },
      performance: async (packageName?: string) => {
        calls.push(`performance:${packageName ?? ''}`);
        return { package: packageName, cpuPercent: 12.5 };
      },
      sendNotification: async (title: string, text: string, tag?: string) => {
        calls.push(`notify:${title}:${text}:${tag ?? ''}`);
      },
      wireless: async (action: string, address?: string, code?: string) => {
        calls.push(`wireless:${action}:${address ?? ''}:${code ?? ''}`);
        return 'connected';
      },
    } as unknown as MobilePort;

    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'mobile.phone',
            params: { action: 'sms', number: '10086', text: 'hello' },
          },
          {
            id: 'n2',
            type: 'mobile.networkInfo',
            params: { output: 'net' },
          },
          {
            id: 'n3',
            type: 'mobile.performance',
            params: { packageName: 'com.example.app', output: 'perf' },
          },
          {
            id: 'n4',
            type: 'mobile.notificationSend',
            params: { title: 'DingBanTongShi', text: 'hello', tag: 'smoke' },
          },
          {
            id: 'n5',
            type: 'mobile.wireless',
            params: { action: 'connect', address: '127.0.0.1:5555', output: 'wireless' },
          },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
          { from: 'n4', to: 'n5' },
        ],
      ),
      { mobile, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.net).toEqual({ ip: '192.168.1.20', ssid: 'DingBanTongShi-WiFi' });
    expect(result.variables.perf).toEqual({ package: 'com.example.app', cpuPercent: 12.5 });
    expect(result.variables.wireless).toBe('connected');
    expect(calls).toEqual([
      'phone:sms:10086:hello',
      'networkInfo',
      'performance:com.example.app',
      'notify:DingBanTongShi:hello:smoke',
      'wireless:connect:127.0.0.1:5555:',
    ]);
  });

  it('unlocks mobile screens and reads contacts', async () => {
    const calls: string[] = [];
    const mobile = {
      unlock: async (code?: string) => {
        calls.push(`unlock:${code ?? ''}`);
      },
      contacts: async (limit?: number) => {
        calls.push(`contacts:${limit}`);
        return [{ name: 'Alice', number: '10086' }];
      },
    } as unknown as MobilePort;

    const result = await runWorkflow(
      workflow(
        [
          { id: 'n1', type: 'mobile.unlock', params: { code: '1234' } },
          { id: 'n2', type: 'mobile.contacts', params: { limit: 5, output: 'contacts' } },
        ],
        [{ from: 'n1', to: 'n2' }],
      ),
      { mobile, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.contacts).toEqual([{ name: 'Alice', number: '10086' }]);
    expect(calls).toEqual(['unlock:1234', 'contacts:5']);
  });

  it('compares screenshots against a baseline', async () => {
    const data = {
      compareImages: async (options: {
        actual: string;
        baseline: string;
        threshold?: number;
        diffPath?: string;
      }) => {
        expect(options).toEqual({
          actual: 'C:/shots/current.png',
          baseline: 'C:/shots/base.png',
          threshold: 0.01,
          diffPath: 'C:/shots/diff.png',
        });
        return {
          match: true,
          reason: 'compared',
          width: 100,
          height: 100,
          baselineWidth: 100,
          baselineHeight: 100,
          changedPixels: 0,
          totalPixels: 10000,
          differenceRatio: 0,
          meanDifference: 0,
          diffPath: 'C:/shots/diff.png',
        };
      },
    } as unknown as DataPort;

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'file.compareImages',
          params: {
            actual: 'C:/shots/current.png',
            baseline: 'C:/shots/base.png',
            threshold: 0.01,
            diffPath: 'C:/shots/diff.png',
            output: 'compare',
          },
        },
      ]),
      { data, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.compare).toMatchObject({ match: true, differenceRatio: 0 });
  });

  it('reads desktop environment and manages services', async () => {
    const calls: string[] = [];
    const desktop = {
      environmentInfo: async () => {
        calls.push('environment');
        return { system: 'Windows', memory: { totalBytes: 1024 } };
      },
      serviceAction: async (action: string, name?: string, filter?: string) => {
        calls.push(`service:${action}:${name ?? ''}:${filter ?? ''}`);
        return action === 'list'
          ? [{ name: 'Spooler', status: 'Running' }]
          : { name, status: 'Running' };
      },
    } as unknown as DesktopPort;

    const result = await runWorkflow(
      workflow(
        [
          { id: 'n1', type: 'desktop.environment', params: { output: 'env' } },
          {
            id: 'n2',
            type: 'desktop.service',
            params: { action: 'list', filter: 'spool', output: 'services' },
          },
          {
            id: 'n3',
            type: 'desktop.service',
            params: { action: 'status', name: 'Spooler', output: 'service' },
          },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
        ],
      ),
      { desktop, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.env).toEqual({ system: 'Windows', memory: { totalBytes: 1024 } });
    expect(result.variables.services).toEqual([{ name: 'Spooler', status: 'Running' }]);
    expect(result.variables.service).toEqual({ name: 'Spooler', status: 'Running' });
    expect(calls).toEqual(['environment', 'service:list::spool', 'service:status:Spooler:']);
  });

  it('sets and clears mobile mock locations', async () => {
    const calls: string[] = [];
    const mobile = {
      location: async (
        action: string,
        latitude?: number,
        longitude?: number,
        accuracy?: number,
      ) => {
        calls.push(`location:${action}:${latitude ?? ''}:${longitude ?? ''}:${accuracy ?? ''}`);
      },
    } as unknown as MobilePort;

    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'mobile.location',
            params: {
              action: 'set',
              latitude: 31.2304,
              longitude: 121.4737,
              accuracy: 5,
            },
          },
          { id: 'n2', type: 'mobile.location', params: { action: 'clear' } },
        ],
        [{ from: 'n1', to: 'n2' }],
      ),
      { mobile, logger },
    );

    expect(result.status).toBe('success');
    expect(calls).toEqual(['location:set:31.2304:121.4737:5', 'location:clear:::']);
  });

  it('sends CDP commands through the browser port', async () => {
    const calls: string[] = [];
    const { browser } = createBrowser();
    browser.cdp = async (method, params) => {
      calls.push(`${method}:${JSON.stringify(params)}`);
      return { result: { type: 'string', value: 'Example' } };
    };

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'browser.cdp',
          params: {
            method: 'Runtime.evaluate',
            params: { expression: 'document.title', returnByValue: true },
            output: 'cdp',
          },
        },
      ]),
      { browser, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.cdp).toEqual({ result: { type: 'string', value: 'Example' } });
    expect(calls).toEqual([
      'Runtime.evaluate:{"expression":"document.title","returnByValue":true}',
    ]);
  });

  it('dispatches desktop registry actions', async () => {
    const calls: string[] = [];
    const desktop = {
      registryAction: async (options: {
        action: string;
        hive?: string;
        key: string;
        name?: string;
        value?: string;
      }) => {
        calls.push(`${options.action}:${options.hive}:${options.key}:${options.name ?? ''}`);
        return { value: 'hello', type: 'string' };
      },
    } as unknown as DesktopPort;

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'desktop.registry',
          params: {
            action: 'read',
            hive: 'HKCU',
            key: 'Software\\DingBanTongShi',
            name: 'Smoke',
            output: 'registry',
          },
        },
      ]),
      { desktop, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.registry).toEqual({ value: 'hello', type: 'string' });
    expect(calls).toEqual(['read:HKCU:Software\\DingBanTongShi:Smoke']);
  });

  it('manages desktop scheduled tasks', async () => {
    const calls: string[] = [];
    const desktop = {
      scheduledTaskAction: async (options: { action: string; name?: string }) => {
        calls.push(`task:${options.action}:${options.name ?? ''}`);
        return options.action === 'list'
          ? [{ name: 'DingBanTongShiDaily', state: 'Ready' }]
          : { name: options.name, status: 'Ready' };
      },
    } as unknown as DesktopPort;

    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'desktop.scheduledTask',
            params: { action: 'list', filter: 'DingBanTongShi', output: 'tasks' },
          },
          {
            id: 'n2',
            type: 'desktop.scheduledTask',
            params: { action: 'status', name: 'DingBanTongShiDaily', output: 'task' },
          },
        ],
        [{ from: 'n1', to: 'n2' }],
      ),
      { desktop, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.tasks).toEqual([{ name: 'DingBanTongShiDaily', state: 'Ready' }]);
    expect(result.variables.task).toEqual({ name: 'DingBanTongShiDaily', status: 'Ready' });
    expect(calls).toEqual(['task:list:', 'task:status:DingBanTongShiDaily']);
  });

  it('reads mobile calendar events', async () => {
    const mobile = {
      calendar: async (limit?: number) => {
        expect(limit).toBe(5);
        return [
          { title: 'Standup', start: '2026-12-12T09:00:00.000Z', end: '2026-12-12T09:30:00.000Z' },
        ];
      },
    } as unknown as MobilePort;

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'mobile.calendar',
          params: { limit: 5, output: 'events' },
        },
      ]),
      { mobile, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.events).toEqual([
      { title: 'Standup', start: '2026-12-12T09:00:00.000Z', end: '2026-12-12T09:30:00.000Z' },
    ]);
  });

  it('dispatches desktop power actions', async () => {
    const calls: string[] = [];
    const desktop = {
      powerAction: async (options: { action: string; delaySeconds?: number; force?: boolean }) => {
        calls.push(`${options.action}:${options.delaySeconds}:${options.force}`);
        return { action: options.action, status: 'scheduled' };
      },
    } as unknown as DesktopPort;

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'desktop.power',
          params: { action: 'restart', delaySeconds: 120, force: true, output: 'power' },
        },
      ]),
      { desktop, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.power).toEqual({ action: 'restart', status: 'scheduled' });
    expect(calls).toEqual(['restart:120:true']);
  });

  it('downloads email attachments', async () => {
    const data = {
      readEmailAttachments: async (options: {
        connection: string;
        saveTo: string;
        subjectFilter?: string;
      }) => {
        expect(options.saveTo).toBe('C:/attachments');
        expect(options.subjectFilter).toBe('statement');
        return [
          {
            emailId: '1',
            from: 'Orders <orders@example.com>',
            subject: 'Daily statement',
            filename: 'report.pdf',
            path: 'C:/attachments/1-report.pdf',
            size: 8,
            contentType: 'application/pdf',
          },
        ];
      },
    } as unknown as DataPort;

    const result = await runWorkflow(
      workflow([
        {
          id: 'n1',
          type: 'integration.emailAttachments',
          params: {
            connection: 'imaps://user:pass@imap.example.com/INBOX',
            saveTo: 'C:/attachments',
            subjectFilter: 'statement',
            output: 'files',
          },
        },
      ]),
      { data, logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.files).toHaveLength(1);
    expect((result.variables.files as Array<{ filename: string }>)[0]?.filename).toBe('report.pdf');
  });

  it('pauses for human rescue with context', async () => {
    const requests: Array<{ title?: string; screenshotPath?: string; prompt: string }> = [];
    const human = {
      confirm: async () => true,
      wait: async (request: { title?: string; screenshotPath?: string; prompt: string }) => {
        requests.push(request);
        return true;
      },
      input: async () => '123456',
    };

    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'human.rescue',
            params: {
              prompt: '请完成短信验证',
              title: '需要短信验证',
              screenshot: false,
            },
          },
          {
            id: 'n2',
            type: 'human.rescue',
            params: {
              prompt: '请输入验证码',
              mode: 'input',
              screenshot: false,
              output: 'code',
            },
          },
        ],
        [{ from: 'n1', to: 'n2' }],
      ),
      { human, logger },
    );

    expect(result.status).toBe('success');
    expect(requests[0]).toMatchObject({
      title: '需要短信验证',
      prompt: '请完成短信验证',
    });
    expect(result.variables.code).toBe('123456');
  });

  it('joins, looks up, groups, filters, sorts and merges tables', async () => {
    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'data.join',
            params: {
              left: [
                ['A-1', 100],
                ['A-2', 200],
              ],
              right: [['A-1', 'paid']],
              leftKey: 0,
              rightKey: 0,
              joinType: 'left',
              output: 'joined',
            },
          },
          {
            id: 'n2',
            type: 'data.lookup',
            params: {
              table: [
                ['A-1', 100],
                ['A-2', 200],
              ],
              lookupTable: [['A-1', 'East']],
              keyColumn: 0,
              lookupKeyColumn: 0,
              valueColumn: 1,
              output: 'looked',
            },
          },
          {
            id: 'n3',
            type: 'data.group',
            params: {
              table: [
                ['East', 100],
                ['East', 50],
                ['West', 20],
              ],
              groupColumn: 0,
              valueColumn: 1,
              aggregate: 'sum',
              output: 'grouped',
            },
          },
          {
            id: 'n4',
            type: 'data.filter',
            params: {
              table: [
                ['A-1', 100],
                ['A-2', 200],
              ],
              columnIndex: 1,
              compare: 'gt',
              value: '150',
              output: 'filtered',
            },
          },
          {
            id: 'n5',
            type: 'data.sort',
            params: {
              table: [
                ['A-2', 200],
                ['A-1', 100],
              ],
              columnIndex: 1,
              output: 'sorted',
            },
          },
          {
            id: 'n6',
            type: 'data.merge',
            params: {
              table: [['A-1']],
              otherTable: [['A-2']],
              output: 'merged',
            },
          },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
          { from: 'n4', to: 'n5' },
          { from: 'n5', to: 'n6' },
        ],
      ),
      { logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.joined).toEqual([
      ['A-1', 100, 'paid'],
      ['A-2', 200],
    ]);
    expect(result.variables.looked).toEqual([
      ['A-1', 100, 'East'],
      ['A-2', 200, null],
    ]);
    expect(result.variables.grouped).toEqual([
      ['East', 150],
      ['West', 20],
    ]);
    expect(result.variables.filtered).toEqual([['A-2', 200]]);
    expect(result.variables.sorted).toEqual([
      ['A-1', 100],
      ['A-2', 200],
    ]);
    expect(result.variables.merged).toEqual([['A-1'], ['A-2']]);
  });

  it('deletes rows and updates cells in table variables', async () => {
    const result = await runWorkflow(
      workflow(
        [
          {
            id: 'n1',
            type: 'data.deleteRows',
            params: {
              table: [
                ['Order', 'Status'],
                ['A-1', 'paid'],
                ['A-2', 'new'],
                ['A-3', 'paid'],
              ],
              startRow: 2,
              count: 2,
              output: 'remaining',
            },
          },
          {
            id: 'n2',
            type: 'data.updateCell',
            params: {
              table: '{{remaining}}',
              row: 2,
              columnIndex: 1,
              value: 'shipped',
              output: 'updated',
            },
          },
        ],
        [{ from: 'n1', to: 'n2' }],
      ),
      { logger },
    );

    expect(result.status).toBe('success');
    expect(result.variables.remaining).toEqual([
      ['Order', 'Status'],
      ['A-3', 'paid'],
    ]);
    expect(result.variables.updated).toEqual([
      ['Order', 'Status'],
      ['A-3', 'shipped'],
    ]);
  });

  it('clicks by image on browser, desktop and mobile', async () => {
    const { browser, calls: browserCalls } = createBrowser();
    const desktopCalls: string[] = [];
    const desktop = {
      click: async (target: string, window?: string) => {
        desktopCalls.push(`click:${target}:${window ?? ''}`);
      },
    } as unknown as DesktopPort;
    const mobileCalls: string[] = [];
    const mobile = {
      tapOn: async (target: string, device?: string) => {
        mobileCalls.push(`tap:${target}:${device ?? ''}`);
      },
    } as unknown as MobilePort;

    const result = await runWorkflow(
      workflow(
        [
          { id: 'n1', type: 'browser.clickImage', params: { path: 'C:/templates/a.png' } },
          {
            id: 'n2',
            type: 'browser.clickImage',
            params: { path: 'C:/templates/b.png', threshold: 0.9 },
          },
          {
            id: 'n3',
            type: 'desktop.clickImage',
            params: { path: 'C:/templates/c.png', window: '记事本', threshold: 0.8 },
          },
          {
            id: 'n4',
            type: 'mobile.tapImage',
            params: { path: 'C:/templates/d.png', device: 'emulator-5554' },
          },
        ],
        [
          { from: 'n1', to: 'n2' },
          { from: 'n2', to: 'n3' },
          { from: 'n3', to: 'n4' },
        ],
      ),
      { browser, desktop, mobile, logger },
    );

    expect(result.status).toBe('success');
    expect(browserCalls).toEqual([
      'click:image=C:/templates/a.png',
      'click:image@0.9=C:/templates/b.png',
    ]);
    expect(desktopCalls).toEqual(['click:image@0.8=C:/templates/c.png:记事本']);
    expect(mobileCalls).toEqual(['tap:image=C:/templates/d.png:emulator-5554']);
  });
});
