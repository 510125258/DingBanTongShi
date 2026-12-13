import type { Workflow } from '@dingbantongshi/workflow-schema';

import { createInitialState, type QueueItem, type RuntimeState } from './model';
import { migrationPlan, recordMigrationPlan } from './migrationAudit';

const STORAGE_KEY = 'dingbantongshi.runtime.workspace.v1';

const RETIRED_NODE =
  /^(?:data\.(?:pdf|word|ppt)\.|data\.excel\.(?:filter|sort|deleteRows|update)$|ocr\.(?:recognize|extractFields)$)/;

interface WorkflowLike {
  nodes?: Array<{ type?: string }>;
}

export function workflowUsesRetiredNode(workflow?: WorkflowLike): boolean {
  return Boolean(
    workflow?.nodes?.some((node) => typeof node.type === 'string' && RETIRED_NODE.test(node.type)),
  );
}

function migrateWorkflowNodes(workflow: Workflow): Workflow {
  const plan = migrationPlan(workflow);
  if (!plan.changed) {
    return workflow;
  }
  recordMigrationPlan('startup', plan, {
    workflowName: workflow.name,
    workflowId: workflow.workflowId,
  });
  return plan.workflow;
}

function migrateWorkflowLibrary(
  library?: Record<string, Workflow>,
): Record<string, Workflow> | undefined {
  if (!library) return undefined;
  let changed = false;
  const next: Record<string, Workflow> = {};
  for (const [id, workflow] of Object.entries(library)) {
    const plan = migrationPlan(workflow);
    if (plan.changed) {
      recordMigrationPlan('startup', plan, {
        workflowName: workflow.name,
        workflowId: id,
      });
      changed = true;
    }
    next[id] = plan.changed ? plan.workflow : workflow;
  }
  return changed ? next : library;
}

export function migrateLegacyRuntimeState(state: RuntimeState): RuntimeState {
  const migrateItem = <
    T extends { workflow?: Workflow; workflowLibrary?: Record<string, Workflow> },
  >(
    item: T,
  ): T => {
    const workflow = item.workflow ? migrateWorkflowNodes(item.workflow) : item.workflow;
    const workflowLibrary = migrateWorkflowLibrary(item.workflowLibrary);
    if (workflow === item.workflow && workflowLibrary === item.workflowLibrary) return item;
    return { ...item, workflow, workflowLibrary };
  };
  return {
    ...state,
    tasks: state.tasks.map(migrateItem),
    queue: state.queue.map(migrateItem),
    running: state.running.map(migrateItem),
  };
}

function retiredIssues(workflow?: Workflow, library?: Record<string, Workflow>): string[] {
  const issues = workflow ? migrationPlan(workflow).issues : [];
  for (const subflow of Object.values(library ?? {})) {
    issues.push(...migrationPlan(subflow).issues);
  }
  return Array.from(new Set(issues.map((issue) => issue.message)));
}

export function pruneRetiredRuntime(state: RuntimeState): RuntimeState {
  const usesRetired = (workflow?: WorkflowLike, library?: Record<string, WorkflowLike>): boolean =>
    workflowUsesRetiredNode(workflow) ||
    Object.values(library ?? {}).some((item) => workflowUsesRetiredNode(item));
  const migratedAt = new Date().toISOString();
  const tasks = state.tasks.map((task) => {
    const issues = retiredIssues(task.workflow, task.workflowLibrary);
    if (issues.length === 0) {
      return task.migrationIssues?.length
        ? { ...task, migrationIssues: undefined, updatedAt: migratedAt }
        : task;
    }
    const unchanged =
      task.enabled === false &&
      task.migrationIssues?.length === issues.length &&
      task.migrationIssues.every((message, index) => message === issues[index]);
    if (unchanged) {
      return task;
    }
    return {
      ...task,
      enabled: false,
      migrationIssues: issues,
      updatedAt: migratedAt,
    };
  });
  const blockedTaskIds = new Set(
    tasks.filter((task) => task.migrationIssues?.length).map((task) => task.id),
  );
  const filterQueue = (item: QueueItem): boolean =>
    !blockedTaskIds.has(item.taskId) && !usesRetired(item.workflow, item.workflowLibrary);
  return {
    ...state,
    tasks,
    queue: state.queue.filter(filterQueue),
    running: state.running.filter(filterQueue),
  };
}

function auditBlockedRuntimeItems(before: RuntimeState, after: RuntimeState): void {
  const previous = new Map(before.tasks.map((task) => [task.id, task]));
  for (const task of after.tasks) {
    if (!task.migrationIssues?.length || previous.get(task.id)?.migrationIssues?.length) {
      continue;
    }
    recordMigrationPlan('startup', migrationPlan(task.workflow, task.workflowLibrary), {
      outcome: 'blocked',
      workflowName: task.name,
      workflowId: task.workflow?.workflowId,
    });
  }
}

export function loadRuntimeState(): RuntimeState {
  try {
    if (typeof localStorage === 'undefined') {
      return createInitialState();
    }
    const text = localStorage.getItem(STORAGE_KEY);
    if (!text) {
      return createInitialState();
    }
    const parsed = JSON.parse(text) as Partial<RuntimeState>;
    const initial = createInitialState();
    const original: RuntimeState = {
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : initial.tasks,
      runs: Array.isArray(parsed.runs) ? parsed.runs : initial.runs,
      queue: Array.isArray(parsed.queue) ? parsed.queue : initial.queue,
      running: Array.isArray(parsed.running)
        ? parsed.running
        : parsed.running
          ? [parsed.running as unknown as QueueItem]
          : [],
      parallelLimit:
        typeof parsed.parallelLimit === 'number'
          ? Math.max(1, Math.min(4, Math.floor(parsed.parallelLimit)))
          : initial.parallelLimit,
      checkpoints:
        parsed.checkpoints &&
        typeof parsed.checkpoints === 'object' &&
        !Array.isArray(parsed.checkpoints)
          ? parsed.checkpoints
          : {},
      notifications: Array.isArray(parsed.notifications)
        ? parsed.notifications
        : initial.notifications,
      pausedByRunId: typeof parsed.pausedByRunId === 'string' ? parsed.pausedByRunId : null,
      offline: typeof parsed.offline === 'boolean' ? parsed.offline : true,
    };
    const migrated = migrateLegacyRuntimeState(original);
    const state = pruneRetiredRuntime(migrated);
    auditBlockedRuntimeItems(migrated, state);
    if (JSON.stringify(state) !== JSON.stringify(original)) {
      saveRuntimeState(state);
    }
    return state;
  } catch {
    return createInitialState();
  }
}

export function saveRuntimeState(state: RuntimeState): void {
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Local storage can be unavailable; in-memory state still works.
  }
}
