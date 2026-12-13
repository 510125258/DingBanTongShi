import { describe, expect, it } from 'vitest';

import type { TrialResult, TrialStep } from './RunPanel';
import {
  buildStepMatrix,
  firstFailedStep,
  summarizeDeviceTrials,
  type DeviceTrialRun,
} from './trialMatrix';

function step(
  nodeId: string,
  status: TrialStep['status'],
  extra: Partial<TrialStep> = {},
): TrialStep {
  return {
    nodeId,
    nodeType: `node.${nodeId}`,
    title: `步骤 ${nodeId}`,
    status,
    attempts: 1,
    durationMs: 10,
    ...extra,
  };
}

function result(steps: TrialStep[]): TrialResult {
  return { status: 'success', durationMs: 100, steps };
}

function run(serial: string, steps?: TrialStep[]): DeviceTrialRun {
  return {
    serial,
    status: 'success',
    result: steps ? result(steps) : undefined,
  };
}

describe('mobile device trial matrix', () => {
  it('aligns steps across devices and marks missing ones', () => {
    const matrix = buildStepMatrix([
      run('device-a', [step('open', 'success'), step('tap', 'failed')]),
      run('device-b', [step('open', 'success'), step('tap', 'success'), step('save', 'success')]),
      run('device-c'),
    ]);

    expect(matrix.serials).toEqual(['device-a', 'device-b', 'device-c']);
    expect(matrix.rows.map((row) => row.nodeId)).toEqual(['open', 'tap', 'save']);
    expect(matrix.rows[0]?.statuses).toEqual({
      'device-a': 'success',
      'device-b': 'success',
      'device-c': 'missing',
    });
    expect(matrix.rows[1]?.statuses['device-a']).toBe('failed');
    expect(matrix.rows[2]?.statuses['device-a']).toBe('missing');
  });

  it('includes nested steps from control structures', () => {
    const matrix = buildStepMatrix([
      run('device-a', [
        step('loop', 'success', {
          subSteps: [step('inside', 'failed')],
        }),
      ]),
      run('device-b', [
        step('loop', 'success', {
          subSteps: [step('inside', 'success')],
        }),
      ]),
    ]);

    expect(matrix.rows.map((row) => row.nodeId)).toEqual(['loop', 'inside']);
    expect(matrix.rows[1]?.statuses).toEqual({
      'device-a': 'failed',
      'device-b': 'success',
    });
  });

  it('prefers the nested failure over its parent', () => {
    const failed = firstFailedStep(
      result([
        step('loop', 'failed', {
          subSteps: [step('before', 'success'), step('inside', 'failed')],
        }),
      ]),
    );

    expect(failed?.nodeId).toBe('inside');
  });

  it('summarizes per-device statuses', () => {
    const summary = summarizeDeviceTrials([
      { serial: 'a', status: 'success' },
      { serial: 'b', status: 'failed' },
      { serial: 'c', status: 'cancelled' },
      { serial: 'd', status: 'running' },
      { serial: 'e', status: 'queued' },
    ]);

    expect(summary).toEqual({
      total: 5,
      success: 1,
      failed: 1,
      cancelled: 1,
      running: 1,
      queued: 1,
    });
  });
});
