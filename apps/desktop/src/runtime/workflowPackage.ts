import { migrateWorkflow, validateWorkflow, type Workflow } from '@dingbantongshi/workflow-schema';

import type { LocalTask } from './model';
import { t } from '../i18n';

export const WORKFLOW_PACKAGE_FORMAT = 'dingbantongshi.workflow-package';
export const WORKFLOW_PACKAGE_VERSION = 1;

export interface WorkflowPackage {
  format: typeof WORKFLOW_PACKAGE_FORMAT;
  version: number;
  exportedAt: string;
  name: string;
  workflow: Workflow;
  workflowLibrary?: Record<string, Workflow>;
}

function subflowIds(workflow: Workflow): string[] {
  const ids = new Set<string>();
  for (const node of workflow.nodes) {
    if (node.type !== 'logic.subflow') {
      continue;
    }
    const workflowId = node.params?.workflowId;
    if (typeof workflowId === 'string' && workflowId.trim()) {
      ids.add(workflowId.trim());
    }
  }
  return [...ids];
}

export function collectWorkflowLibrary(
  workflow: Workflow,
  tasks: LocalTask[],
): Record<string, Workflow> {
  const library: Record<string, Workflow> = {};
  const visit = (current: Workflow): void => {
    for (const workflowId of subflowIds(current)) {
      if (library[workflowId] || workflowId === workflow.workflowId) {
        continue;
      }
      const task = tasks.find((item) => item.workflow.workflowId === workflowId);
      if (!task) {
        continue;
      }
      library[workflowId] = task.workflow;
      visit(task.workflow);
    }
  };
  visit(workflow);
  return library;
}

export function buildWorkflowPackage(task: LocalTask, tasks: LocalTask[]): WorkflowPackage {
  const library = {
    ...collectWorkflowLibrary(task.workflow, tasks),
    ...(task.workflowLibrary ?? {}),
  };
  return {
    format: WORKFLOW_PACKAGE_FORMAT,
    version: WORKFLOW_PACKAGE_VERSION,
    exportedAt: new Date().toISOString(),
    name: task.name,
    workflow: task.workflow,
    ...(Object.keys(library).length > 0 ? { workflowLibrary: library } : {}),
  };
}

export function parseWorkflowPackage(text: string): WorkflowPackage {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(
      t('ui.runtime.workflowPackageTs.fileIsNotValidJson', { value: String(error) }),
      { cause: error },
    );
  }
  if (!value || typeof value !== 'object') {
    throw new Error(t('ui.runtime.workflowPackageTs.theProcessPackageFormatIsInvalid'));
  }
  const record = value as Partial<WorkflowPackage>;
  if (record.format !== WORKFLOW_PACKAGE_FORMAT) {
    throw new Error(t('ui.runtime.workflowPackageTs.notADingBanTongShiProcessPackageFile'));
  }
  if (record.version !== WORKFLOW_PACKAGE_VERSION) {
    throw new Error(
      t('ui.runtime.workflowPackageTs.unsupportedWorkflowPackageVersion', {
        value: String(record.version),
      }),
    );
  }
  const rawWorkflow = record.workflow as Workflow | undefined;
  if (!rawWorkflow || typeof rawWorkflow !== 'object') {
    throw new Error(t('ui.runtime.workflowPackageTs.processPackageIsMissingWorkflow'));
  }
  const migration = migrateWorkflow(rawWorkflow);
  if (migration.issues.length > 0) {
    throw new Error(
      t('ui.runtime.workflowPackageTs.workflowValidationFailed', {
        value: migration.issues[0]?.message ?? t('ui.runtime.workflowPackageTs.unknownError'),
      }),
    );
  }
  const workflow = migration.workflow;
  const validation = validateWorkflow(workflow);
  if (!validation.valid) {
    const issue = validation.issues[0];
    throw new Error(
      t('ui.runtime.workflowPackageTs.workflowValidationFailed', {
        value: issue
          ? `${issue.path} ${issue.message}`
          : t('ui.runtime.workflowPackageTs.unknownError'),
      }),
    );
  }
  const library: Record<string, Workflow> = {};
  if (record.workflowLibrary && typeof record.workflowLibrary === 'object') {
    for (const [workflowId, item] of Object.entries(record.workflowLibrary)) {
      const migrated = migrateWorkflow(item);
      if (migrated.issues.length > 0) {
        throw new Error(
          t('ui.runtime.workflowPackageTs.subflowValidationFailed', { workflowId: workflowId }),
        );
      }
      const candidate = migrated.workflow;
      const result = validateWorkflow(candidate);
      if (!result.valid) {
        throw new Error(
          t('ui.runtime.workflowPackageTs.subflowValidationFailed', { workflowId: workflowId }),
        );
      }
      library[workflowId] = candidate;
    }
  }
  return {
    format: WORKFLOW_PACKAGE_FORMAT,
    version: WORKFLOW_PACKAGE_VERSION,
    exportedAt:
      typeof record.exportedAt === 'string' ? record.exportedAt : new Date().toISOString(),
    name:
      typeof record.name === 'string' && record.name.trim() ? record.name.trim() : workflow.name,
    workflow,
    ...(Object.keys(library).length > 0 ? { workflowLibrary: library } : {}),
  };
}

export function packageFileName(name: string): string {
  const stem = name
    .replace(/[\\/:*?"<>|]/g, '-')
    .trim()
    .slice(0, 60);
  return `${stem || 'dingbantongshi-flow'}.dingbantongshi.json`;
}
