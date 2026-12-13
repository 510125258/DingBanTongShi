import type { Workflow } from '@dingbantongshi/workflow-schema';

import type { FailureAlertConfig } from '../failureAlert';
import type { UnattendedConfig } from '../config';
import type { RuntimeState } from './model';
import { t } from '../i18n';

export const SERVICE_SCHEDULE_TYPES = new Set(['daily', 'weekly', 'monthly', 'interval', 'cron']);

export function hasServiceSchedules(state: RuntimeState): boolean {
  return state.tasks.some(
    (task) =>
      task.enabled && Boolean(task.workflow) && SERVICE_SCHEDULE_TYPES.has(task.schedule.type),
  );
}

export function buildServiceConfig(
  config: UnattendedConfig,
  state: RuntimeState,
  alert: FailureAlertConfig,
  overrides: Partial<UnattendedConfig> = {},
): Record<string, unknown> {
  const effective = { ...config, ...overrides };
  const byTaskId: Record<string, Workflow> = {};
  const byWorkflowId: Record<string, Workflow> = {};
  const scheduledTasks: Array<Record<string, unknown>> = [];
  for (const task of state.tasks) {
    if (!task.enabled || !task.workflow) {
      continue;
    }
    byTaskId[task.id] = task.workflow;
    byWorkflowId[task.workflow.workflowId] = task.workflow;
    if (SERVICE_SCHEDULE_TYPES.has(task.schedule.type)) {
      scheduledTasks.push({
        id: task.id,
        name: task.name,
        workflowId: task.workflow.workflowId,
        schedule: task.schedule,
        nextRunAt: task.nextRunAt,
        lastRunAt: task.lastRunAt ?? null,
        inputs: task.scheduleInputs ?? null,
        missedRunPolicy: task.missedRunPolicy ?? 'run',
        priority: task.priority ?? 0,
      });
    }
  }
  return {
    enabled: effective.enabled && effective.mode === 'service',
    queueId: effective.queueId,
    robotGroupId: effective.robotGroupId,
    intervalSeconds: effective.intervalSeconds,
    robotName: t('ui.runtime.serviceConfigTs.dingbantongshiUnattendedService'),
    capabilities: ['browser', 'desktop', 'data', 'file', 'ocr'],
    showBrowser: effective.showBrowser,
    runTimeoutSeconds: 600,
    alert,
    workflowsByTaskId: byTaskId,
    workflowsByWorkflowId: byWorkflowId,
    scheduledTasks,
  };
}
