import { describe, expect, it } from 'vitest';

import type { ExecutionStep, LocalRun } from './model';
import { analyzeRuns, classifyFailure } from './runDiagnostics';

function run(
  id: string,
  status: LocalRun['status'],
  startedAt: string,
  options: {
    taskId?: string;
    taskName?: string;
    error?: string;
    steps?: ExecutionStep[];
    diagnosticPath?: string;
  } = {},
): LocalRun {
  return {
    id,
    taskId: options.taskId ?? 'task-1',
    taskName: options.taskName ?? '每日报表',
    trigger: 'manual',
    status,
    startedAt,
    finishedAt: startedAt,
    durationMs: 1200,
    steps: options.steps ?? [],
    error: options.error
      ? { code: 'ELEMENT_NOT_FOUND', businessMessage: options.error, message: options.error }
      : undefined,
    diagnosticPath: options.diagnosticPath,
    summaryStatus: 'pending',
  };
}

function failedStep(nodeId: string, message: string, subSteps?: ExecutionStep[]): ExecutionStep {
  return {
    nodeId,
    nodeType: 'browser.click',
    title: nodeId,
    status: 'failed',
    attempts: 1,
    durationMs: 100,
    error: { code: 'ELEMENT_NOT_FOUND', businessMessage: message, message },
    subSteps,
  };
}

describe('run diagnostics', () => {
  it('classifies common failure categories', () => {
    expect(classifyFailure('ELEMENT_NOT_FOUND waiting for selector #submit')).toBe('selector');
    expect(classifyFailure('net::ERR_CONNECTION_REFUSED')).toBe('network');
    expect(classifyFailure('request timed out after 30000ms')).toBe('timeout');
    expect(classifyFailure('401 unauthorized')).toBe('auth');
    expect(classifyFailure('EACCES access denied')).toBe('permission');
    expect(classifyFailure('page crash')).toBe('page');
    expect(classifyFailure('invalid JSON schema')).toBe('data');
  });

  it('marks a task as flaky and aggregates failed steps', () => {
    const diagnostics = analyzeRuns([
      run('r1', 'success', '2026-12-10T08:00:00.000Z'),
      run('r2', 'failed', '2026-12-10T09:00:00.000Z', {
        error: 'ELEMENT_NOT_FOUND waiting for selector #submit',
        steps: [failedStep('step-1', 'ELEMENT_NOT_FOUND waiting for selector #submit')],
      }),
      run('r3', 'failed', '2026-12-10T10:00:00.000Z', {
        error: 'ELEMENT_NOT_FOUND waiting for selector #submit',
        steps: [
          failedStep('container', 'container failed', [
            failedStep('step-1', 'ELEMENT_NOT_FOUND waiting for selector #submit'),
          ]),
        ],
      }),
    ]);

    expect(diagnostics.flakyTaskCount).toBe(1);
    expect(diagnostics.failedRuns).toBe(2);
    expect(diagnostics.tasks[0]).toMatchObject({
      taskId: 'task-1',
      total: 3,
      success: 1,
      failed: 2,
      flaky: true,
      consecutiveFailures: 2,
      topCategory: 'selector',
    });
    expect(diagnostics.tasks[0]?.failedSteps[0]).toMatchObject({
      nodeId: 'step-1',
      count: 2,
      category: 'selector',
    });
    expect(diagnostics.unstableStepCount).toBe(1);
    expect(diagnostics.recentFailures).toHaveLength(2);
    expect(diagnostics.recentFailures[0]?.runId).toBe('r3');
  });

  it('stops consecutive failure counting at the latest success', () => {
    const diagnostics = analyzeRuns([
      run('r1', 'success', '2026-12-10T10:00:00.000Z'),
      run('r2', 'failed', '2026-12-10T09:00:00.000Z', { error: 'timed out' }),
    ]);

    expect(diagnostics.tasks[0]?.consecutiveFailures).toBe(0);
  });

  it('limits the analysis window per task', () => {
    const diagnostics = analyzeRuns(
      [
        run('r1', 'failed', '2026-12-10T10:00:00.000Z', { error: 'timed out' }),
        run('r2', 'success', '2026-12-10T09:00:00.000Z'),
      ],
      { windowPerTask: 1 },
    );

    expect(diagnostics.tasks[0]?.total).toBe(1);
    expect(diagnostics.tasks[0]?.failed).toBe(1);
  });
});
