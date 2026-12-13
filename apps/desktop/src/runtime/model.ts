import {
  advanceAfterRun,
  isDue,
  nextRunAt,
  normalizeHotkey,
  normalizeWebhookPath,
  type FileWatchEvent,
  type Schedule,
  type WebhookMethod,
} from '@dingbantongshi/local-scheduler';
import type { Workflow } from '@dingbantongshi/workflow-schema';

import { resumeVariables, stepResumePlan } from './resume';
import { t } from '../i18n';

export type RunTrigger =
  | 'manual'
  | 'schedule'
  | 'hotkey'
  | 'file'
  | 'webhook'
  | 'email'
  | 'taskComplete'
  | 'startup'
  | 'recovery';
export type RunStatus = 'success' | 'failed' | 'cancelled';
export type RecoveryAction = 'retried' | 'continued' | 'skipped' | 'stopped' | 'resumed';

export interface ExecutionErrorDetail {
  code: string;
  category?: 'business' | 'technical' | 'human';
  retryable?: boolean;
  businessMessage: string;
  message: string;
  businessCode?: string;
}

export interface ExecutionStep {
  nodeId: string;
  nodeType: string;
  title?: string;
  status: 'success' | 'failed' | 'skipped';
  attempts: number;
  durationMs: number;
  error?: ExecutionErrorDetail;
  screenshot?: string;
  subSteps?: ExecutionStep[];
}

export interface RunCompensation {
  workflowId: string;
  status: 'success' | 'failed';
  durationMs: number;
  steps: ExecutionStep[];
  error?: ExecutionErrorDetail;
}

export interface ExecutionResult {
  status: RunStatus;
  durationMs: number;
  steps: ExecutionStep[];
  error?: ExecutionErrorDetail;
  compensation?: RunCompensation;
  runId?: number;
  variables?: Record<string, unknown>;
  subworkflows?: Record<string, Workflow>;
}

export interface LocalTask {
  id: string;
  draftId: string;
  name: string;
  workflow: Workflow;
  workflowLibrary?: Record<string, Workflow>;
  tags?: string[];
  folder?: string;
  schedule: Schedule;
  scheduleInputs?: Record<string, unknown>;
  missedRunPolicy?: 'run' | 'skip';
  priority?: number;
  browserProfile?: string;
  /** Android serials this task fans out to; empty means the default device. */
  mobileDevices?: string[];
  /** Cloud release environment used instead of the local workflow snapshot. */
  releaseEnvironment?: 'dev' | 'test' | 'prod';
  /** Retired nodes that block this task until it is migrated manually. */
  migrationIssues?: string[];
  enabled: boolean;
  nextRunAt: string | null;
  lastRunAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LocalRun {
  id: string;
  taskId: string;
  taskName: string;
  trigger: RunTrigger;
  status: RunStatus;
  mobileDevice?: string;
  releaseEnvironment?: 'dev' | 'test' | 'prod';
  releaseId?: string;
  releaseVersion?: number;
  releaseCanary?: boolean;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  steps: ExecutionStep[];
  error?: ExecutionErrorDetail;
  compensation?: RunCompensation;
  recovery?: RecoveryAction;
  diagnosticPath?: string;
  summaryStatus: 'pending' | 'synced';
  workflowSnapshot?: Workflow;
  subflowSnapshots?: Record<string, Workflow>;
  variables?: Record<string, unknown>;
  inputs?: Record<string, unknown>;
}

export interface QueueItem {
  id: string;
  taskId: string;
  taskName: string;
  trigger: RunTrigger;
  requestedAt: string;
  workflow?: Workflow;
  workflowLibrary?: Record<string, Workflow>;
  inputs?: Record<string, unknown>;
  priority?: number;
  browserProfile?: string;
  /** Android serial assigned to this run when the task uses a device pool. */
  mobileDevice?: string;
  /** Resolve the workflow from this cloud release environment before running. */
  releaseEnvironment?: 'dev' | 'test' | 'prod';
  /** Assigned when the item moves from the queue to an active slot. */
  runId?: string;
  resumedFromCheckpoint?: boolean;
}

export interface HumanConfirmation {
  id: string;
  kind: 'confirm' | 'wait' | 'input';
  prompt: string;
  nodeId: string;
  createdAt: string;
  timeoutMs: number;
  defaultValue?: string;
  title?: string;
  screenshotPath?: string;
}

export interface AppNotification {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  message: string;
  createdAt: string;
  read: boolean;
}

export interface RunCheckpoint {
  runId: string;
  nodeId: string;
  variables: Record<string, unknown>;
  updatedAt: string;
}

export interface RuntimeState {
  tasks: LocalTask[];
  runs: LocalRun[];
  queue: QueueItem[];
  running: QueueItem[];
  parallelLimit: number;
  checkpoints: Record<string, RunCheckpoint>;
  notifications: AppNotification[];
  pausedByRunId: string | null;
  offline: boolean;
}

function id(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function makeRunId(): string {
  return id('run');
}

function nowIso(): string {
  return new Date().toISOString();
}

export function createInitialState(): RuntimeState {
  return {
    tasks: [],
    runs: [],
    queue: [],
    running: [],
    parallelLimit: 1,
    checkpoints: {},
    notifications: [],
    pausedByRunId: null,
    offline: true,
  };
}

export function scheduledNextRun(schedule: Schedule, from: Date = new Date()): string | null {
  const next = nextRunAt(schedule, from);
  return next ? next.toISOString() : null;
}

export function createTask(options: {
  draftId: string;
  name: string;
  workflow: Workflow;
  workflowLibrary?: Record<string, Workflow>;
  tags?: string[];
  folder?: string;
  schedule?: Schedule;
  missedRunPolicy?: 'run' | 'skip';
  priority?: number;
}): LocalTask {
  const schedule = options.schedule ?? { type: 'manual' };
  const timestamp = nowIso();
  return {
    id: id('task'),
    draftId: options.draftId,
    name: options.name,
    workflow: options.workflow,
    ...(options.workflowLibrary && Object.keys(options.workflowLibrary).length > 0
      ? { workflowLibrary: options.workflowLibrary }
      : {}),
    ...(options.tags && options.tags.length > 0 ? { tags: options.tags } : {}),
    ...(options.folder?.trim() ? { folder: options.folder.trim() } : {}),
    schedule,
    ...(options.missedRunPolicy === 'skip' ? { missedRunPolicy: 'skip' as const } : {}),
    ...(typeof options.priority === 'number' && options.priority !== 0
      ? { priority: options.priority }
      : {}),
    enabled: true,
    nextRunAt: scheduledNextRun(schedule),
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function activeHotkeyAccelerators(tasks: LocalTask[]): string[] {
  const accelerators = new Set<string>();
  for (const task of tasks) {
    if (!task.enabled || task.schedule.type !== 'hotkey') {
      continue;
    }
    const accelerator = normalizeHotkey(task.schedule.accelerator);
    if (accelerator) {
      accelerators.add(accelerator);
    }
  }
  return [...accelerators].sort();
}

export function matchHotkeyTasks(tasks: LocalTask[], payload: string): LocalTask[] {
  const accelerator = normalizeHotkey(payload) ?? payload;
  return tasks.filter((task) => {
    if (!task.enabled || task.schedule.type !== 'hotkey') {
      return false;
    }
    const candidate = normalizeHotkey(task.schedule.accelerator) ?? task.schedule.accelerator;
    return candidate === accelerator;
  });
}

export interface FileWatchTrigger {
  path: string;
  event: FileWatchEvent;
}

export interface WebhookTrigger {
  port: number;
  path: string;
  method: WebhookMethod;
  secret?: string;
}

export interface FileTriggerPayload {
  path: string;
  event: FileWatchEvent;
}

export interface WebhookTriggerPayload {
  port: number;
  path: string;
  method: string;
}

export interface EmailWatchTrigger {
  id: string;
  host: string;
  port: number;
  username: string;
  password?: string;
  secretName?: string;
  mailbox: string;
  fromContains?: string;
  subjectContains?: string;
  attachmentContains?: string;
  attachmentExtension?: string;
  attachmentDir?: string;
}

export interface EmailAttachment {
  name: string;
  mimeType: string;
  size: number;
  path?: string;
}

export interface EmailTriggerPayload {
  watchId: string;
  from: string;
  subject: string;
  messageId?: string;
  attachments?: EmailAttachment[];
}

export interface EmailTriggerError {
  watchId: string;
  message: string;
}

function normalizeWatchPath(value: string): string {
  return value.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

export function activeFileWatches(tasks: LocalTask[]): FileWatchTrigger[] {
  const watches = new Map<string, FileWatchTrigger>();
  for (const task of tasks) {
    if (!task.enabled || task.schedule.type !== 'fileWatch') {
      continue;
    }
    const path = task.schedule.path.trim();
    if (!path) {
      continue;
    }
    const watch = { path, event: task.schedule.event };
    watches.set(`${normalizeWatchPath(path)}|${watch.event}`, watch);
  }
  return [...watches.values()];
}

export function matchFileWatchTasks(tasks: LocalTask[], payload: FileTriggerPayload): LocalTask[] {
  const path = normalizeWatchPath(payload.path);
  return tasks.filter((task) => {
    if (!task.enabled || task.schedule.type !== 'fileWatch') {
      return false;
    }
    return normalizeWatchPath(task.schedule.path) === path && task.schedule.event === payload.event;
  });
}

export function activeWebhooks(tasks: LocalTask[]): WebhookTrigger[] {
  const webhooks = new Map<string, WebhookTrigger>();
  for (const task of tasks) {
    if (!task.enabled || task.schedule.type !== 'webhook') {
      continue;
    }
    const path = normalizeWebhookPath(task.schedule.path);
    if (!path) {
      continue;
    }
    const webhook: WebhookTrigger = {
      port: task.schedule.port,
      path,
      method: task.schedule.method,
      ...(task.schedule.secret ? { secret: task.schedule.secret } : {}),
    };
    webhooks.set(`${webhook.port}|${webhook.method}|${webhook.path}`, webhook);
  }
  return [...webhooks.values()];
}

export function matchWebhookTasks(tasks: LocalTask[], payload: WebhookTriggerPayload): LocalTask[] {
  const path = normalizeWebhookPath(payload.path);
  const method = payload.method.toUpperCase();
  return tasks.filter((task) => {
    if (!task.enabled || task.schedule.type !== 'webhook') {
      return false;
    }
    return (
      task.schedule.port === payload.port &&
      normalizeWebhookPath(task.schedule.path) === path &&
      task.schedule.method === method
    );
  });
}

export function emailWatchId(schedule: {
  host: string;
  port: number;
  username: string;
  mailbox: string;
  fromContains?: string;
  subjectContains?: string;
  attachmentContains?: string;
  attachmentExtension?: string;
  attachmentDir?: string;
}): string {
  return JSON.stringify([
    schedule.host.trim().toLowerCase(),
    schedule.port,
    schedule.username.trim().toLowerCase(),
    schedule.mailbox.trim(),
    schedule.fromContains?.trim() ?? '',
    schedule.subjectContains?.trim() ?? '',
    schedule.attachmentContains?.trim() ?? '',
    schedule.attachmentExtension?.trim().toLowerCase() ?? '',
    schedule.attachmentDir?.trim() ?? '',
  ]);
}

export function activeEmailWatches(tasks: LocalTask[]): EmailWatchTrigger[] {
  const watches = new Map<string, EmailWatchTrigger>();
  for (const task of tasks) {
    if (!task.enabled || task.schedule.type !== 'email') {
      continue;
    }
    const schedule = task.schedule;
    if (
      !schedule.host.trim() ||
      !schedule.username.trim() ||
      !schedule.mailbox.trim() ||
      (!schedule.password && !schedule.secretName)
    ) {
      continue;
    }
    const id = emailWatchId(schedule);
    watches.set(id, {
      id,
      host: schedule.host.trim(),
      port: schedule.port,
      username: schedule.username.trim(),
      ...(schedule.password ? { password: schedule.password } : {}),
      ...(schedule.secretName ? { secretName: schedule.secretName } : {}),
      mailbox: schedule.mailbox.trim(),
      ...(schedule.fromContains ? { fromContains: schedule.fromContains } : {}),
      ...(schedule.subjectContains ? { subjectContains: schedule.subjectContains } : {}),
      ...(schedule.attachmentContains ? { attachmentContains: schedule.attachmentContains } : {}),
      ...(schedule.attachmentExtension
        ? { attachmentExtension: schedule.attachmentExtension }
        : {}),
      ...(schedule.attachmentDir ? { attachmentDir: schedule.attachmentDir } : {}),
    });
  }
  return [...watches.values()];
}

export function matchEmailTasks(tasks: LocalTask[], payload: EmailTriggerPayload): LocalTask[] {
  return tasks.filter(
    (task) =>
      task.enabled &&
      task.schedule.type === 'email' &&
      emailWatchId(task.schedule) === payload.watchId,
  );
}

export function startupTasks(tasks: LocalTask[]): LocalTask[] {
  return tasks.filter((task) => task.enabled && task.schedule.type === 'startup');
}

function taskCompleteReaches(
  adjacency: Map<string, string[]>,
  from: string,
  target: string,
  seen = new Set<string>(),
): boolean {
  if (from === target) {
    return true;
  }
  if (seen.has(from)) {
    return false;
  }
  seen.add(from);
  return (adjacency.get(from) ?? []).some((next) =>
    taskCompleteReaches(adjacency, next, target, seen),
  );
}

export function taskCompleteDependents(
  tasks: LocalTask[],
  sourceTaskId: string,
  status: 'success' | 'failed',
): LocalTask[] {
  const adjacency = new Map<string, string[]>();
  for (const task of tasks) {
    if (task.enabled && task.schedule.type === 'taskComplete') {
      const list = adjacency.get(task.schedule.taskId) ?? [];
      list.push(task.id);
      adjacency.set(task.schedule.taskId, list);
    }
  }

  const expected = status === 'success' ? 'success' : 'failure';
  return tasks.filter((task) => {
    if (!task.enabled || task.schedule.type !== 'taskComplete') {
      return false;
    }
    if (task.schedule.taskId !== sourceTaskId) {
      return false;
    }
    if (task.schedule.on !== 'any' && task.schedule.on !== expected) {
      return false;
    }
    return !taskCompleteReaches(adjacency, task.id, sourceTaskId);
  });
}

export function enqueueTaskCompleteDependents(
  state: RuntimeState,
  sourceTaskId: string,
  status: 'success' | 'failed',
): RuntimeState {
  let next = state;
  for (const task of taskCompleteDependents(state.tasks, sourceTaskId, status)) {
    next = enqueueTask(next, task.id, 'taskComplete');
  }
  return next;
}

export function upsertTaskFromDraft(
  state: RuntimeState,
  options: {
    draftId: string;
    name: string;
    workflow: Workflow;
    schedule?: Schedule;
  },
): RuntimeState {
  const existingIndex = state.tasks.findIndex((task) => task.draftId === options.draftId);
  if (existingIndex < 0) {
    return { ...state, tasks: [createTask(options), ...state.tasks] };
  }

  const existing = state.tasks[existingIndex]!;
  const schedule = options.schedule ?? existing.schedule;
  const scheduleChanged = JSON.stringify(schedule) !== JSON.stringify(existing.schedule);
  const updated: LocalTask = {
    ...existing,
    name: options.name,
    workflow: options.workflow,
    schedule,
    nextRunAt: scheduleChanged ? scheduledNextRun(schedule) : existing.nextRunAt,
    updatedAt: nowIso(),
  };
  const tasks = [...state.tasks];
  tasks[existingIndex] = updated;
  return { ...state, tasks };
}

export function addImportedTask(
  state: RuntimeState,
  options: {
    name: string;
    workflow: Workflow;
    workflowLibrary?: Record<string, Workflow>;
  },
): RuntimeState {
  const task = createTask({
    draftId: id('import'),
    name: options.name.trim() || options.workflow.name || t('ui.runtime.modelTs.importedProcess'),
    workflow: options.workflow,
    workflowLibrary: options.workflowLibrary,
    schedule: { type: 'manual' },
  });
  return { ...state, tasks: [task, ...state.tasks] };
}

export function setTaskFolder(state: RuntimeState, taskId: string, folder: string): RuntimeState {
  return {
    ...state,
    tasks: state.tasks.map((task) =>
      task.id === taskId
        ? {
            ...task,
            ...(folder.trim() ? { folder: folder.trim() } : { folder: undefined }),
            updatedAt: nowIso(),
          }
        : task,
    ),
  };
}

export function setTaskTags(state: RuntimeState, taskId: string, tags: string[]): RuntimeState {
  return {
    ...state,
    tasks: state.tasks.map((task) =>
      task.id === taskId
        ? {
            ...task,
            ...(tags.length > 0 ? { tags } : { tags: undefined }),
            updatedAt: nowIso(),
          }
        : task,
    ),
  };
}

export function updateTaskSchedule(
  state: RuntimeState,
  taskId: string,
  schedule: Schedule,
  scheduleInputs?: Record<string, unknown>,
  missedRunPolicy?: 'run' | 'skip',
): RuntimeState {
  return {
    ...state,
    tasks: state.tasks.map((task) =>
      task.id === taskId
        ? {
            ...task,
            schedule,
            ...(scheduleInputs !== undefined
              ? {
                  scheduleInputs:
                    Object.keys(scheduleInputs).length > 0 ? scheduleInputs : undefined,
                }
              : {}),
            ...(missedRunPolicy !== undefined
              ? {
                  missedRunPolicy: missedRunPolicy === 'skip' ? 'skip' : undefined,
                }
              : {}),
            nextRunAt: scheduledNextRun(schedule),
            updatedAt: nowIso(),
          }
        : task,
    ),
  };
}

function isScheduledTaskSchedule(schedule: Schedule): boolean {
  return (
    schedule.type === 'daily' ||
    schedule.type === 'weekly' ||
    schedule.type === 'monthly' ||
    schedule.type === 'interval' ||
    schedule.type === 'cron'
  );
}

export function applyMissedRunPolicy(state: RuntimeState, now: Date = new Date()): RuntimeState {
  return {
    ...state,
    tasks: state.tasks.map((task) => {
      if (
        !task.enabled ||
        task.missedRunPolicy !== 'skip' ||
        !isScheduledTaskSchedule(task.schedule) ||
        !task.nextRunAt
      ) {
        return task;
      }
      const due = new Date(task.nextRunAt);
      if (Number.isNaN(due.getTime()) || due.getTime() > now.getTime()) {
        return task;
      }
      return {
        ...task,
        nextRunAt: scheduledNextRun(task.schedule, now),
        updatedAt: nowIso(),
      };
    }),
  };
}

export interface ServiceScheduleEntry {
  taskId: string;
  lastRunAt?: string | null;
  nextRunAt?: string | null;
}

export function mergeServiceScheduleState(
  state: RuntimeState,
  entries: ServiceScheduleEntry[],
): RuntimeState {
  if (entries.length === 0) {
    return state;
  }
  const byTask = new Map(entries.map((entry) => [entry.taskId, entry]));
  let changed = false;
  const tasks = state.tasks.map((task) => {
    const entry = byTask.get(task.id);
    if (!entry) {
      return task;
    }
    const lastRunAt = entry.lastRunAt ?? task.lastRunAt;
    const nextRunAt = entry.nextRunAt === undefined ? task.nextRunAt : entry.nextRunAt;
    if (lastRunAt === task.lastRunAt && nextRunAt === task.nextRunAt) {
      return task;
    }
    changed = true;
    return {
      ...task,
      ...(lastRunAt ? { lastRunAt } : {}),
      nextRunAt,
      updatedAt: nowIso(),
    };
  });
  return changed ? { ...state, tasks } : state;
}

export function setRunCheckpoint(
  state: RuntimeState,
  runId: string,
  nodeId: string,
  variables: Record<string, unknown> | undefined,
): RuntimeState {
  const item = state.running.find((entry) => entry.runId === runId);
  if (!item?.workflow) {
    return state;
  }
  const bodyMembers = new Set(
    item.workflow.nodes.flatMap((node) => [
      ...(node.body ?? []),
      ...(node.catchBody ?? []),
      ...(node.finallyBody ?? []),
    ]),
  );
  if (bodyMembers.has(nodeId)) {
    return state;
  }
  return {
    ...state,
    checkpoints: {
      ...state.checkpoints,
      [runId]: {
        runId,
        nodeId,
        variables: resumeVariables(item.workflow, variables),
        updatedAt: nowIso(),
      },
    },
  };
}

export function resumeInterruptedRuns(state: RuntimeState): RuntimeState {
  if (state.running.length === 0) {
    return Object.keys(state.checkpoints).length > 0 ? { ...state, checkpoints: {} } : state;
  }
  let changed = false;
  const running = state.running.map((item) => {
    const checkpoint = item.runId ? state.checkpoints[item.runId] : undefined;
    if (!checkpoint || !item.workflow) {
      return item;
    }
    const node = item.workflow.nodes.find((entry) => entry.id === checkpoint.nodeId);
    if (!node) {
      return item;
    }
    changed = true;
    return {
      ...item,
      workflow: { ...item.workflow, startNodeId: checkpoint.nodeId },
      inputs: resumeVariables(item.workflow, checkpoint.variables),
      resumedFromCheckpoint: true,
    };
  });
  if (!changed) {
    return state;
  }
  return { ...state, running };
}

export function setTaskPriority(
  state: RuntimeState,
  taskId: string,
  priority: number,
): RuntimeState {
  return {
    ...state,
    tasks: state.tasks.map((task) =>
      task.id === taskId
        ? {
            ...task,
            ...(priority ? { priority } : { priority: undefined }),
            updatedAt: nowIso(),
          }
        : task,
    ),
  };
}

export function setTaskCompensationWorkflow(
  state: RuntimeState,
  taskId: string,
  workflowId: string,
): RuntimeState {
  const id = workflowId.trim();
  const owner = state.tasks.find((task) => task.id === taskId);
  const source =
    id &&
    (state.tasks.find((task) => task.workflow.workflowId === id)?.workflow ??
      owner?.workflowLibrary?.[id]);
  return {
    ...state,
    tasks: state.tasks.map((task) =>
      task.id === taskId
        ? {
            ...task,
            workflow: {
              ...task.workflow,
              onFailure: id
                ? {
                    workflowId: id,
                    ...(task.workflow.onFailure?.when
                      ? { when: task.workflow.onFailure.when }
                      : {}),
                  }
                : undefined,
            },
            ...(source
              ? {
                  workflowLibrary: {
                    ...(task.workflowLibrary ?? {}),
                    [id]: source,
                  },
                }
              : {}),
            updatedAt: nowIso(),
          }
        : task,
    ),
  };
}

export function setTaskBrowserProfile(
  state: RuntimeState,
  taskId: string,
  profile: string,
): RuntimeState {
  const browserProfile = profile.trim().slice(0, 60);
  return {
    ...state,
    tasks: state.tasks.map((task) =>
      task.id === taskId
        ? {
            ...task,
            ...(browserProfile ? { browserProfile } : { browserProfile: undefined }),
            updatedAt: nowIso(),
          }
        : task,
    ),
  };
}

export function normalizeMobileDevices(devices: string[] | undefined): string[] {
  return [...new Set((devices ?? []).map((device) => device.trim()).filter(Boolean))].slice(0, 32);
}

export function setTaskMobileDevices(
  state: RuntimeState,
  taskId: string,
  devices: string[],
): RuntimeState {
  const mobileDevices = normalizeMobileDevices(devices);
  return {
    ...state,
    tasks: state.tasks.map((task) =>
      task.id === taskId
        ? {
            ...task,
            ...(mobileDevices.length > 0 ? { mobileDevices } : { mobileDevices: undefined }),
            updatedAt: nowIso(),
          }
        : task,
    ),
  };
}

export function setTaskReleaseEnvironment(
  state: RuntimeState,
  taskId: string,
  environment: 'dev' | 'test' | 'prod' | undefined,
): RuntimeState {
  return {
    ...state,
    tasks: state.tasks.map((task) =>
      task.id === taskId
        ? {
            ...task,
            ...(environment
              ? { releaseEnvironment: environment }
              : { releaseEnvironment: undefined }),
            updatedAt: nowIso(),
          }
        : task,
    ),
  };
}

export function setParallelLimit(state: RuntimeState, limit: number): RuntimeState {
  return { ...state, parallelLimit: Math.max(1, Math.min(4, Math.floor(limit) || 1)) };
}

export function setTaskEnabled(
  state: RuntimeState,
  taskId: string,
  enabled: boolean,
): RuntimeState {
  return {
    ...state,
    tasks: state.tasks.map((task) =>
      task.id === taskId
        ? {
            ...task,
            enabled,
            nextRunAt: enabled ? scheduledNextRun(task.schedule) : null,
            updatedAt: nowIso(),
          }
        : task,
    ),
  };
}

export function removeTask(state: RuntimeState, taskId: string): RuntimeState {
  const pausedRun = state.pausedByRunId
    ? state.runs.find((run) => run.id === state.pausedByRunId)
    : undefined;
  return {
    ...state,
    tasks: state.tasks.filter((task) => task.id !== taskId),
    queue: state.queue.filter((item) => item.taskId !== taskId),
    pausedByRunId: pausedRun?.taskId === taskId ? null : state.pausedByRunId,
  };
}

export function enqueueTask(
  state: RuntimeState,
  taskId: string,
  trigger: RunTrigger,
  workflow?: Workflow,
  workflowLibrary?: Record<string, Workflow>,
  inputs?: Record<string, unknown>,
  mobileDevice?: string | null,
): RuntimeState {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) {
    return state;
  }
  const pool = normalizeMobileDevices(task.mobileDevices);
  const targets: Array<string | undefined> =
    mobileDevice === null
      ? [undefined]
      : mobileDevice !== undefined
        ? [mobileDevice]
        : pool.length > 0
          ? pool
          : [undefined];
  const activeKey = (item: { taskId: string; mobileDevice?: string }): string =>
    `${item.taskId}\u0000${item.mobileDevice?.trim() ?? ''}`;
  const active = new Set([...state.running, ...state.queue].map(activeKey));
  const selected = targets.filter(
    (device) => !active.has(activeKey({ taskId, mobileDevice: device })),
  );
  if (selected.length === 0) {
    return state;
  }
  const effectiveInputs =
    inputs ?? (trigger !== 'manual' && trigger !== 'recovery' ? task.scheduleInputs : undefined);
  return {
    ...state,
    queue: [
      ...state.queue,
      ...selected.map((device) => {
        const withDevice =
          device && device.trim()
            ? { ...(effectiveInputs ?? {}), device: device.trim() }
            : effectiveInputs;
        return {
          id: id('queue'),
          taskId,
          taskName: task.name,
          trigger,
          requestedAt: nowIso(),
          workflow: workflow ?? task.workflow,
          workflowLibrary,
          ...(withDevice && Object.keys(withDevice).length > 0 ? { inputs: withDevice } : {}),
          ...(typeof task.priority === 'number' && task.priority !== 0
            ? { priority: task.priority }
            : {}),
          ...(task.browserProfile ? { browserProfile: task.browserProfile } : {}),
          ...(task.releaseEnvironment ? { releaseEnvironment: task.releaseEnvironment } : {}),
          ...(device ? { mobileDevice: device } : {}),
        };
      }),
    ],
  };
}

export function enqueueDueTasks(state: RuntimeState, now: Date = new Date()): RuntimeState {
  let next = state;
  for (const task of state.tasks) {
    if (isDue(task, now)) {
      next = enqueueTask(next, task.id, 'schedule');
      next = {
        ...next,
        tasks: next.tasks.map((item) =>
          item.id === task.id
            ? {
                ...item,
                nextRunAt: scheduledNextRun(item.schedule, now),
                updatedAt: nowIso(),
              }
            : item,
        ),
      };
    }
  }
  return next;
}

const HUMAN_NODE_TYPES = new Set(['human.confirm', 'human.wait', 'human.input', 'human.raise']);

function workflowNeedsHuman(workflow?: Workflow): boolean {
  return Boolean(workflow?.nodes.some((node) => HUMAN_NODE_TYPES.has(node.type)));
}

function workflowOpensBrowser(workflow?: Workflow): boolean {
  return Boolean(workflow?.nodes.some((node) => node.type.startsWith('browser.')));
}

function browserProfileKey(item: QueueItem): string {
  if (!workflowOpensBrowser(item.workflow)) return '';
  return item.browserProfile?.trim() || 'default';
}

function mobileDeviceKey(item: QueueItem): string {
  return item.mobileDevice?.trim() ?? '';
}

export function startNext(state: RuntimeState): RuntimeState {
  if (state.pausedByRunId || state.queue.length === 0) {
    return state;
  }
  const limit = Math.max(1, Math.min(4, Math.floor(state.parallelLimit || 1)));
  if (state.running.length >= limit) {
    return state;
  }
  const ordered = [...state.queue].sort(
    (left, right) =>
      (right.priority ?? 0) - (left.priority ?? 0) ||
      left.requestedAt.localeCompare(right.requestedAt),
  );
  const activeProfiles = new Set(
    state.running.map(browserProfileKey).filter((profile) => profile.length > 0),
  );
  const activeDevices = new Set(
    state.running.map(mobileDeviceKey).filter((device) => device.length > 0),
  );
  let anyHuman = state.running.some((item) => workflowNeedsHuman(item.workflow));
  const started: QueueItem[] = [];
  for (const item of ordered) {
    if (state.running.length + started.length >= limit) {
      break;
    }
    const profile = browserProfileKey(item);
    if (profile && activeProfiles.has(profile)) {
      continue;
    }
    const device = mobileDeviceKey(item);
    if (device && activeDevices.has(device)) {
      continue;
    }
    const needsHuman = workflowNeedsHuman(item.workflow);
    if (needsHuman) {
      if (anyHuman || state.running.length + started.length > 0) {
        continue;
      }
      anyHuman = true;
    } else if (anyHuman) {
      continue;
    }
    started.push({ ...item, runId: item.runId ?? makeRunId() });
    if (profile) activeProfiles.add(profile);
    if (device) activeDevices.add(device);
  }
  if (started.length === 0) {
    return state;
  }
  const startedIds = new Set(started.map((item) => item.id));
  return {
    ...state,
    running: [...state.running, ...started],
    queue: ordered.filter((item) => !startedIds.has(item.id)),
  };
}

function notification(
  type: AppNotification['type'],
  title: string,
  message: string,
): AppNotification {
  return {
    id: id('notice'),
    type,
    title,
    message,
    createdAt: nowIso(),
    read: false,
  };
}

export function completeRun(
  state: RuntimeState,
  run: Omit<LocalRun, 'summaryStatus'> & { summaryStatus?: 'pending' | 'synced' },
): RuntimeState {
  const checkpoints = { ...state.checkpoints };
  delete checkpoints[run.id];
  const finishedRun: LocalRun = {
    ...run,
    summaryStatus: run.summaryStatus ?? (state.offline ? 'pending' : 'synced'),
  };
  const failed = finishedRun.status === 'failed';
  return {
    ...state,
    running: state.running.filter((item) =>
      item.runId ? item.runId !== finishedRun.id : item.taskId !== finishedRun.taskId,
    ),
    checkpoints,
    runs: [finishedRun, ...state.runs].slice(0, 200),
    tasks: state.tasks.map((task) =>
      task.id === finishedRun.taskId
        ? {
            ...task,
            lastRunAt: finishedRun.finishedAt,
            nextRunAt: advanceAfterRun(task.schedule, new Date(finishedRun.finishedAt)),
            updatedAt: nowIso(),
          }
        : task,
    ),
    pausedByRunId: failed ? finishedRun.id : state.pausedByRunId,
    notifications: [
      notification(
        failed ? 'error' : 'success',
        failed
          ? t('ui.runtime.modelTs.failedToRun', { taskName: finishedRun.taskName })
          : t('ui.runtime.modelTs.finishedRunning', { taskName: finishedRun.taskName }),
        failed
          ? (finishedRun.error?.businessMessage ??
              t('ui.runtime.modelTs.pleaseCheckTheRunningHistoryAndChooseA'))
          : t('ui.runtime.modelTs.stepsSeconds', {
              length: finishedRun.steps.length,
              value: (finishedRun.durationMs / 1000).toFixed(1),
            }),
      ),
      ...state.notifications,
    ].slice(0, 50),
  };
}

function taskForRun(state: RuntimeState, runId: string): { run: LocalRun; task: LocalTask } | null {
  const run = state.runs.find((item) => item.id === runId);
  if (!run) {
    return null;
  }
  const task = state.tasks.find((item) => item.id === run.taskId);
  return task ? { run, task } : null;
}

function markRecovery(state: RuntimeState, runId: string, recovery: RecoveryAction): RuntimeState {
  return {
    ...state,
    runs: state.runs.map((run) => (run.id === runId ? { ...run, recovery } : run)),
  };
}

export function retryRun(
  state: RuntimeState,
  runId: string,
  mode: 'retry' | 'continue',
): RuntimeState {
  const found = taskForRun(state, runId);
  if (!found) {
    return state;
  }
  const cleared = { ...state, pausedByRunId: null };
  return enqueueTask(
    markRecovery(cleared, runId, mode === 'retry' ? 'retried' : 'continued'),
    found.task.id,
    'recovery',
    undefined,
    undefined,
    found.run.inputs,
    found.run.mobileDevice ?? null,
  );
}

export function resumeRunFromFailedStep(state: RuntimeState, runId: string): RuntimeState {
  const found = taskForRun(state, runId);
  if (!found) {
    return state;
  }
  const plan = stepResumePlan(found.run);
  if (!plan) {
    return state;
  }
  const device = found.run.mobileDevice?.trim() ?? '';
  const sameDevice = (item: QueueItem): boolean =>
    item.taskId === found.task.id && (item.mobileDevice?.trim() ?? '') === device;
  if (state.running.some(sameDevice) || state.queue.some(sameDevice)) {
    return state;
  }
  return {
    ...state,
    pausedByRunId: null,
    runs: state.runs.map((run) =>
      run.id === runId ? { ...run, recovery: 'resumed' as const } : run,
    ),
    queue: [
      ...state.queue,
      {
        id: id('queue'),
        taskId: found.task.id,
        taskName: t('ui.runtime.modelTs.resumeFromFailedStep', { name: found.task.name }),
        trigger: 'recovery',
        requestedAt: nowIso(),
        workflow: plan.workflow,
        workflowLibrary: plan.subflowSnapshots,
        inputs: plan.variables,
        ...(typeof found.task.priority === 'number' && found.task.priority !== 0
          ? { priority: found.task.priority }
          : {}),
        ...(found.task.browserProfile ? { browserProfile: found.task.browserProfile } : {}),
        ...(found.task.releaseEnvironment
          ? { releaseEnvironment: found.task.releaseEnvironment }
          : {}),
        ...(device ? { mobileDevice: device } : {}),
      },
    ],
  };
}

export function replaySnapshot(state: RuntimeState, runId: string): RuntimeState {
  const run = state.runs.find((item) => item.id === runId);
  if (!run?.workflowSnapshot) {
    return state;
  }
  return enqueueTask(
    state,
    run.taskId,
    'recovery',
    run.workflowSnapshot,
    run.subflowSnapshots,
    run.inputs,
    run.mobileDevice ?? null,
  );
}

export function skipFailedStep(state: RuntimeState, runId: string): RuntimeState {
  const found = taskForRun(state, runId);
  if (!found) {
    return state;
  }
  const failedNodeId = found.run.steps.find((step) => step.status === 'failed')?.nodeId;
  if (!failedNodeId) {
    return retryRun(state, runId, 'retry');
  }
  const workflow: Workflow = {
    ...found.task.workflow,
    nodes: found.task.workflow.nodes.map((node) =>
      node.id === failedNodeId ? { ...node, onError: 'continue' } : node,
    ),
  };
  const cleared = { ...state, pausedByRunId: null };
  return enqueueTask(
    markRecovery(cleared, runId, 'skipped'),
    found.task.id,
    'recovery',
    workflow,
    undefined,
    found.run.inputs,
  );
}

export function stopAfterRun(state: RuntimeState, runId: string): RuntimeState {
  const found = taskForRun(state, runId);
  const cleared = { ...state, pausedByRunId: null };
  if (!found) {
    return cleared;
  }
  return markRecovery(
    {
      ...cleared,
      queue: cleared.queue.filter((item) => item.taskId !== found.task.id),
    },
    runId,
    'stopped',
  );
}

export function attachDiagnostic(state: RuntimeState, runId: string, path: string): RuntimeState {
  return {
    ...state,
    runs: state.runs.map((run) => (run.id === runId ? { ...run, diagnosticPath: path } : run)),
    notifications: [
      notification('info', t('ui.runtime.modelTs.diagnosticPackageHasBeenGenerated'), path),
      ...state.notifications,
    ].slice(0, 50),
  };
}

export function addNotification(
  state: RuntimeState,
  type: AppNotification['type'],
  title: string,
  message: string,
): RuntimeState {
  return {
    ...state,
    notifications: [notification(type, title, message), ...state.notifications].slice(0, 50),
  };
}

export function markNotificationRead(state: RuntimeState, noticeId: string): RuntimeState {
  return {
    ...state,
    notifications: state.notifications.map((notice) =>
      notice.id === noticeId ? { ...notice, read: true } : notice,
    ),
  };
}

export function markAllNotificationsRead(state: RuntimeState): RuntimeState {
  return {
    ...state,
    notifications: state.notifications.map((notice) => ({ ...notice, read: true })),
  };
}

export function unreadCount(state: RuntimeState): number {
  return state.notifications.filter((notice) => !notice.read).length;
}

export function pendingSummaryCount(state: RuntimeState): number {
  return state.runs.filter((run) => run.summaryStatus === 'pending').length;
}

export function markSummariesSynced(state: RuntimeState): RuntimeState {
  return {
    ...state,
    runs: state.runs.map((run) => ({ ...run, summaryStatus: 'synced' })),
  };
}

export function setOffline(state: RuntimeState, offline: boolean): RuntimeState {
  if (!offline) {
    return {
      ...state,
      offline,
      runs: state.runs.map((run) => ({ ...run, summaryStatus: 'synced' })),
    };
  }
  return { ...state, offline };
}

export function queuePosition(state: RuntimeState, taskId: string): number {
  if (state.running.some((item) => item.taskId === taskId)) {
    return 0;
  }
  const index = state.queue.findIndex((item) => item.taskId === taskId);
  return index < 0 ? -1 : index + 1;
}
