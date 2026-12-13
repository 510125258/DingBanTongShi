#!/usr/bin/env node

import { performance } from 'node:perf_hooks';

import { createLogger } from '@dingbantongshi/execution-logger';

import { runWorkflow } from './dist/index.js';

const logger = createLogger({
  level: 'error',
  sink: { write: () => undefined },
});

const browser = {
  open: async () => undefined,
  click: async () => undefined,
  type: async () => undefined,
  select: async () => undefined,
  download: async (_target, saveTo) => saveTo,
  upload: async () => undefined,
  readTable: async () => [],
  waitFor: async () => undefined,
  screenshot: async () => undefined,
};

function argument(name, fallback) {
  const prefix = `--${name}=`;
  const value = process.argv.find((item) => item.startsWith(prefix));
  return value ? Number(value.slice(prefix.length)) : fallback;
}

const steps = Math.max(1, Math.floor(argument('steps', 1000)));
const repeat = Math.max(1, Math.floor(argument('repeat', 3)));
const warmup = Math.max(0, Math.floor(argument('warmup', 1)));
const maxMsPerStep = argument('max-ms-per-step', 0);
const maxHeapMb = argument('max-heap-mb', 0);

const nodes = Array.from({ length: steps }, (_, index) => ({
  id: `n${index}`,
  type: 'browser.open',
  params: { url: 'https://example.com' },
}));
const edges = Array.from({ length: nodes.length - 1 }, (_, index) => ({
  from: `n${index}`,
  to: `n${index + 1}`,
}));

async function runOnce() {
  const started = performance.now();
  const result = await runWorkflow(
    {
      schemaVersion: '0.1',
      workflowId: 'benchmark',
      name: 'benchmark',
      nodes,
      edges,
    },
    { browser, logger },
  );
  const durationMs = performance.now() - started;
  if (result.status !== 'success' || result.steps.length !== steps) {
    throw new Error(`benchmark run failed: status=${result.status} steps=${result.steps.length}`);
  }
  return durationMs;
}

function percentile(values, ratio) {
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1);
  return sorted[Math.max(0, index)];
}

for (let index = 0; index < warmup; index += 1) {
  await runOnce();
}

const memoryBefore = process.memoryUsage();
const durations = [];
for (let index = 0; index < repeat; index += 1) {
  durations.push(await runOnce());
}
const memoryAfter = process.memoryUsage();

const p50 = percentile(durations, 0.5);
const p95 = percentile(durations, 0.95);
const heapDeltaMb = (memoryAfter.heapUsed - memoryBefore.heapUsed) / 1024 / 1024;
const report = {
  steps,
  repeat,
  warmup,
  runsMs: durations.map((value) => Number(value.toFixed(2))),
  p50Ms: Number(p50.toFixed(2)),
  p95Ms: Number(p95.toFixed(2)),
  p50MsPerStep: Number((p50 / steps).toFixed(3)),
  p95MsPerStep: Number((p95 / steps).toFixed(3)),
  stepsPerSecond: Math.round(steps / (p50 / 1000)),
  heapUsedMb: Number((memoryAfter.heapUsed / 1024 / 1024).toFixed(2)),
  rssMb: Number((memoryAfter.rss / 1024 / 1024).toFixed(2)),
  heapDeltaMb: Number(heapDeltaMb.toFixed(2)),
};

console.log(JSON.stringify(report, null, 2));

const failures = [];
if (maxMsPerStep > 0 && report.p95MsPerStep > maxMsPerStep) {
  failures.push(`p95 ${report.p95MsPerStep} ms/step exceeds ${maxMsPerStep}`);
}
if (maxHeapMb > 0 && report.heapUsedMb > maxHeapMb) {
  failures.push(`heap ${report.heapUsedMb} MB exceeds ${maxHeapMb} MB`);
}
if (failures.length > 0) {
  console.error(`performance budget exceeded: ${failures.join('; ')}`);
  process.exit(1);
}
