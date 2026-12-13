import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { RunResult } from '@dingbantongshi/workflow-engine';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { RunStore } from '../src/index';

let directory: string;
let store: RunStore;

const result: RunResult = {
  workflowId: 'demo',
  status: 'success',
  startedAt: '2026-12-07T00:00:00.000Z',
  durationMs: 123,
  variables: { orders: [['A-1']] },
  steps: [
    {
      nodeId: 'n1',
      nodeType: 'browser.open',
      title: '打开网页',
      status: 'success',
      attempts: 1,
      durationMs: 50,
    },
    {
      nodeId: 'n2',
      nodeType: 'browser.click',
      title: '点击',
      status: 'failed',
      attempts: 2,
      durationMs: 73,
      error: {
        code: 'ELEMENT_NOT_FOUND',
        category: 'technical',
        retryable: true,
        message: 'not found',
        businessMessage: '找不到',
      },
      screenshot: 'C:/DingBanTongShi/screenshots/step-n2.png',
    },
  ],
};

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dingbantongshi-runs-'));
  store = await RunStore.open(join(directory, 'runs.db'));
});

afterEach(async () => {
  store?.close();
  await rm(directory, { recursive: true, force: true });
});

describe('RunStore', () => {
  it('records a run and its steps', () => {
    const runId = store.recordRun(result);

    expect(runId).toBeGreaterThan(0);
    const detail = store.getRun(runId);

    expect(detail?.workflowId).toBe('demo');
    expect(detail?.variables).toEqual({ orders: [['A-1']] });
    expect(detail?.steps).toHaveLength(2);
    expect(detail?.steps[1]?.errorCode).toBe('ELEMENT_NOT_FOUND');
    expect(detail?.steps[1]?.screenshot).toContain('step-n2');
  });

  it('lists runs newest first', () => {
    store.recordRun(result);
    store.recordRun({ ...result, workflowId: 'second' });

    const runs = store.listRuns();

    expect(runs).toHaveLength(2);
    expect(runs[0]?.workflowId).toBe('second');
  });

  it('returns null for a missing run', () => {
    expect(store.getRun(9999)).toBeNull();
  });
});
