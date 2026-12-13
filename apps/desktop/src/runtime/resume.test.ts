import type { Workflow } from '@dingbantongshi/workflow-schema';
import { describe, expect, it } from 'vitest';

import {
  addImportedTask,
  createInitialState,
  resumeRunFromFailedStep,
  type LocalRun,
} from './model';
import { stepResumePlan } from './resume';

function workflow(overrides: Partial<Workflow> = {}): Workflow {
  return {
    schemaVersion: '0.1',
    workflowId: 'wf-resume',
    name: '续跑测试',
    startNodeId: 'n1',
    nodes: [
      { id: 'n1', type: 'logic.wait', params: { ms: 1 } },
      { id: 'n2', type: 'logic.wait', params: { ms: 1 } },
      { id: 'n3', type: 'logic.wait', params: { ms: 1 } },
    ],
    edges: [
      { from: 'n1', to: 'n2' },
      { from: 'n2', to: 'n3' },
    ],
    variables: {
      user: { type: 'string', value: '' },
      password: { type: 'secretRef', value: 'vault-password' },
    },
    ...overrides,
  };
}

function failedRun(patch: Partial<LocalRun> = {}): LocalRun {
  return {
    id: 'run-failed',
    taskId: 'task-resume',
    taskName: '续跑测试',
    trigger: 'manual',
    status: 'failed',
    startedAt: '2026-12-08T08:00:00.000Z',
    finishedAt: '2026-12-08T08:00:03.000Z',
    durationMs: 3000,
    steps: [
      {
        nodeId: 'n1',
        nodeType: 'logic.wait',
        status: 'success',
        attempts: 1,
        durationMs: 100,
      },
      {
        nodeId: 'n2',
        nodeType: 'logic.wait',
        status: 'failed',
        attempts: 1,
        durationMs: 100,
        error: { code: 'X', businessMessage: '失败', message: 'boom' },
      },
    ],
    error: { code: 'X', businessMessage: '失败', message: 'boom' },
    summaryStatus: 'pending',
    workflowSnapshot: workflow(),
    variables: { user: 'alice', password: '[REDACTED]', count: 2, __stopMessage: '' },
    ...patch,
  };
}

describe('step resume', () => {
  it('starts at the failed node with non-secret variables', () => {
    const plan = stepResumePlan(failedRun());

    expect(plan).not.toBeNull();
    expect(plan!.nodeId).toBe('n2');
    expect(plan!.workflow.startNodeId).toBe('n2');
    expect(plan!.variables).toEqual({ user: 'alice', count: 2 });
  });

  it('resumes container and loop-body failures from the enclosing container', () => {
    const loopWorkflow = workflow({
      nodes: [
        { id: 'loop', type: 'logic.while', body: ['inside'], params: { condition: 'true' } },
        { id: 'inside', type: 'logic.wait', params: { ms: 1 } },
      ],
      edges: [],
    });
    const bodyFailure = stepResumePlan(
      failedRun({
        workflowSnapshot: loopWorkflow,
        steps: [
          {
            nodeId: 'inside',
            nodeType: 'logic.wait',
            status: 'failed',
            attempts: 1,
            durationMs: 1,
          },
        ],
      }),
    );
    expect(bodyFailure).not.toBeNull();
    expect(bodyFailure!.nodeId).toBe('loop');
    expect(bodyFailure!.workflow.startNodeId).toBe('loop');

    const containerFailure = stepResumePlan(
      failedRun({
        workflowSnapshot: loopWorkflow,
        steps: [
          {
            nodeId: 'loop',
            nodeType: 'logic.while',
            status: 'failed',
            attempts: 1,
            durationMs: 1,
          },
        ],
      }),
    );
    expect(containerFailure).not.toBeNull();
    expect(containerFailure!.nodeId).toBe('loop');
  });

  it('walks nested containers up to the outermost resume point', () => {
    const nested = workflow({
      nodes: [
        {
          id: 'outer',
          type: 'logic.try',
          body: ['inner'],
          catchBody: [],
          finallyBody: [],
        },
        { id: 'inner', type: 'logic.while', body: ['leaf'], params: { condition: 'true' } },
        { id: 'leaf', type: 'logic.wait', params: { ms: 1 } },
      ],
      edges: [],
    });
    const plan = stepResumePlan(
      failedRun({
        workflowSnapshot: nested,
        steps: [
          {
            nodeId: 'leaf',
            nodeType: 'logic.wait',
            status: 'failed',
            attempts: 1,
            durationMs: 1,
          },
        ],
      }),
    );
    expect(plan).not.toBeNull();
    expect(plan!.nodeId).toBe('outer');
    expect(plan!.workflow.startNodeId).toBe('outer');
  });

  it('requires a failed run and a workflow snapshot', () => {
    expect(stepResumePlan(failedRun({ status: 'success' }))).toBeNull();
    expect(stepResumePlan(failedRun({ workflowSnapshot: undefined }))).toBeNull();
  });

  it('enqueues a recovery run and marks the original run resumed', () => {
    const task = {
      name: '续跑测试',
      workflow: workflow(),
      draftId: 'draft-resume',
      schedule: { type: 'manual' as const },
    };
    let state = addImportedTask(createInitialState(), task);
    const run = failedRun({ taskId: state.tasks[0]!.id });
    state = { ...state, runs: [run], pausedByRunId: run.id };

    const resumed = resumeRunFromFailedStep(state, run.id);

    expect(resumed.pausedByRunId).toBeNull();
    expect(resumed.runs[0]?.recovery).toBe('resumed');
    expect(resumed.queue).toHaveLength(1);
    expect(resumed.queue[0]).toMatchObject({
      taskId: run.taskId,
      trigger: 'recovery',
      workflow: { startNodeId: 'n2' },
      inputs: { user: 'alice', count: 2 },
    });
    expect(resumed.queue[0]?.taskName).toContain('从失败步骤续跑');
  });
});
