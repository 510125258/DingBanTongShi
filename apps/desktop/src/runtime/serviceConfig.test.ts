import type { Workflow } from '@dingbantongshi/workflow-schema';
import { describe, expect, it } from 'vitest';

import type { FailureAlertConfig } from '../failureAlert';
import {
  addImportedTask,
  createInitialState,
  mergeServiceScheduleState,
  updateTaskSchedule,
} from './model';
import { buildServiceConfig, hasServiceSchedules } from './serviceConfig';

const alert: FailureAlertConfig = {
  enabled: false,
  provider: 'wecom',
  webhookUrl: '',
  cooldownMinutes: 5,
};

function workflow(id: string): Workflow {
  return {
    schemaVersion: '0.1',
    workflowId: id,
    name: id,
    startNodeId: 'wait',
    nodes: [{ id: 'wait', type: 'logic.wait', params: { ms: 1 } }],
    edges: [],
  };
}

describe('service config', () => {
  it('includes enabled scheduled tasks and their workflows', () => {
    let state = addImportedTask(createInitialState(), {
      name: '每天对账',
      workflow: workflow('wf-daily'),
    });
    state = addImportedTask(state, {
      name: '手动任务',
      workflow: workflow('wf-manual'),
    });
    const scheduledId = state.tasks.find((task) => task.name === '每天对账')!.id;
    state = updateTaskSchedule(
      state,
      scheduledId,
      { type: 'daily', time: '09:00' },
      { account: 'A' },
      'skip',
    );

    const config = buildServiceConfig(
      {
        enabled: true,
        mode: 'service',
        queueId: '',
        robotGroupId: '',
        intervalSeconds: 5,
        showBrowser: false,
      },
      state,
      alert,
    );

    expect(config.enabled).toBe(true);
    expect((config.scheduledTasks as unknown[]).length).toBe(1);
    expect((config.scheduledTasks as Array<Record<string, unknown>>)[0]).toMatchObject({
      id: scheduledId,
      name: '每天对账',
      workflowId: 'wf-daily',
      inputs: { account: 'A' },
      missedRunPolicy: 'skip',
    });
    expect(Object.keys(config.workflowsByTaskId as object)).toHaveLength(2);
    expect(hasServiceSchedules(state)).toBe(true);
  });

  it('keeps the service disabled outside service mode', () => {
    const state = addImportedTask(createInitialState(), {
      name: '手动任务',
      workflow: workflow('wf-manual'),
    });
    const config = buildServiceConfig(
      {
        enabled: true,
        mode: 'app',
        queueId: 'q1',
        robotGroupId: '',
        intervalSeconds: 5,
        showBrowser: false,
      },
      state,
      alert,
    );
    expect(config.enabled).toBe(false);
    expect(hasServiceSchedules(state)).toBe(false);
  });

  it('merges schedule state without touching unknown tasks', () => {
    let state = addImportedTask(createInitialState(), {
      name: '每天对账',
      workflow: workflow('wf-daily'),
    });
    const taskId = state.tasks[0]!.id;
    state = updateTaskSchedule(state, taskId, { type: 'daily', time: '09:00' });

    const merged = mergeServiceScheduleState(state, [
      {
        taskId,
        lastRunAt: '2026-12-08T09:00:00.000Z',
        nextRunAt: '2026-12-09T09:00:00.000Z',
      },
      { taskId: 'missing-task', nextRunAt: null },
    ]);

    expect(merged.tasks[0]?.lastRunAt).toBe('2026-12-08T09:00:00.000Z');
    expect(merged.tasks[0]?.nextRunAt).toBe('2026-12-09T09:00:00.000Z');
    expect(merged.tasks[0]).not.toBe(state.tasks[0]);
  });
});
