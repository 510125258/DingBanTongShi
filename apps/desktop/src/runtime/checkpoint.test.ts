import type { Workflow } from '@dingbantongshi/workflow-schema';
import { describe, expect, it } from 'vitest';

import {
  addImportedTask,
  completeRun,
  createInitialState,
  resumeInterruptedRuns,
  setRunCheckpoint,
  type RuntimeState,
} from './model';

function workflow(): Workflow {
  return {
    schemaVersion: '0.1',
    workflowId: 'wf-checkpoint',
    name: 'checkpoint',
    startNodeId: 'n1',
    nodes: [
      { id: 'n1', type: 'logic.wait', params: { ms: 1 } },
      { id: 'n2', type: 'logic.wait', params: { ms: 1 } },
      { id: 'loop', type: 'logic.while', body: ['inside'], params: { condition: 'true' } },
      { id: 'inside', type: 'logic.wait', params: { ms: 1 } },
    ],
    edges: [{ from: 'n1', to: 'n2' }],
    variables: {
      publicValue: { type: 'string' },
      password: { type: 'secretRef', value: 'vault-password' },
    },
  };
}

function runningState(): RuntimeState {
  const state = addImportedTask(createInitialState(), {
    name: 'checkpoint task',
    workflow: workflow(),
  });
  const task = state.tasks[0]!;
  return {
    ...state,
    running: [
      {
        id: 'queue-checkpoint',
        taskId: task.id,
        taskName: task.name,
        trigger: 'manual',
        requestedAt: '2026-12-09T00:00:00.000Z',
        runId: 'run-checkpoint',
        workflow: task.workflow,
      },
    ],
  };
}

describe('run checkpoints', () => {
  it('stores top-level nodes with secret variables filtered', () => {
    const state = setRunCheckpoint(runningState(), 'run-checkpoint', 'n2', {
      publicValue: 'ok',
      password: '[REDACTED]',
    });

    expect(state.checkpoints['run-checkpoint']).toMatchObject({
      runId: 'run-checkpoint',
      nodeId: 'n2',
      variables: { publicValue: 'ok' },
    });
  });

  it('does not checkpoint nodes inside loop/try containers', () => {
    const state = runningState();
    const next = setRunCheckpoint(state, 'run-checkpoint', 'inside', { publicValue: 'ok' });
    expect(next.checkpoints).toEqual({});
  });

  it('resumes an interrupted run at the checkpoint node', () => {
    let state = setRunCheckpoint(runningState(), 'run-checkpoint', 'n2', {
      publicValue: 'ok',
      password: '[REDACTED]',
    });
    state = resumeInterruptedRuns(state);

    expect(state.running[0]?.workflow?.startNodeId).toBe('n2');
    expect(state.running[0]?.inputs).toEqual({ publicValue: 'ok' });
    expect(state.running[0]?.resumedFromCheckpoint).toBe(true);
  });

  it('clears the checkpoint when the run completes', () => {
    let state = setRunCheckpoint(runningState(), 'run-checkpoint', 'n2', {
      publicValue: 'ok',
    });
    state = completeRun(state, {
      id: 'run-checkpoint',
      taskId: state.tasks[0]!.id,
      taskName: 'checkpoint task',
      trigger: 'manual',
      status: 'success',
      startedAt: '2026-12-09T00:00:00.000Z',
      finishedAt: '2026-12-09T00:00:01.000Z',
      durationMs: 1000,
      steps: [],
    });

    expect(state.checkpoints).toEqual({});
  });
});
