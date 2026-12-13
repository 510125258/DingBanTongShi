import { performance } from 'node:perf_hooks';

import { describe, expect, it } from 'vitest';

import { runWorkflow, type BrowserPort } from '../src/index';
import type { Workflow } from '@dingbantongshi/workflow-schema';

const enabled = process.env.DINGBANTONGSHI_PERF === '1';

const browser = {
  open: async () => undefined,
  click: async () => undefined,
  type: async () => undefined,
  select: async () => undefined,
  download: async (_target: string, saveTo: string) => saveTo,
  upload: async () => undefined,
  readTable: async () => [],
  waitFor: async () => undefined,
  screenshot: async () => undefined,
} as BrowserPort;

function benchmarkWorkflow(steps: number): Workflow {
  return {
    schemaVersion: '0.1',
    workflowId: 'performance',
    name: 'performance',
    nodes: Array.from({ length: steps }, (_, index) => ({
      id: `n${index}`,
      type: 'browser.open',
      params: { url: 'https://example.com' },
    })),
    edges: Array.from({ length: steps - 1 }, (_, index) => ({
      from: `n${index}`,
      to: `n${index + 1}`,
    })),
  };
}

describe.skipIf(!enabled)('engine performance budget', () => {
  it('runs 1000 steps within the low-spec budget', async () => {
    const workflow = benchmarkWorkflow(1000);
    await runWorkflow(workflow, { browser });

    const memoryBefore = process.memoryUsage().heapUsed;
    const durations: number[] = [];
    for (let index = 0; index < 3; index += 1) {
      const started = performance.now();
      const result = await runWorkflow(workflow, { browser });
      durations.push(performance.now() - started);
      expect(result.status).toBe('success');
      expect(result.steps).toHaveLength(1000);
    }
    const p95 = [...durations].sort((left, right) => left - right)[2]!;
    const perStep = p95 / 1000;
    const heapDeltaMb = (process.memoryUsage().heapUsed - memoryBefore) / 1024 / 1024;

    expect(perStep).toBeLessThan(5);
    expect(heapDeltaMb).toBeLessThan(200);
  });
});
