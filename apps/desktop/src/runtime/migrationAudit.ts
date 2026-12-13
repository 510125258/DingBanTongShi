import {
  migrateWorkflow,
  type ValidationIssue,
  type Workflow,
} from '@dingbantongshi/workflow-schema';

import { t } from '../i18n';

export type MigrationAuditSource =
  'startup' | 'package-import' | 'cloud-template' | 'release-run' | 'batch';

export type MigrationAuditOutcome = 'migrated' | 'blocked' | 'removed';

export interface MigrationRewrite {
  from: string;
  to: string;
  count: number;
}

export interface MigrationPlan {
  workflow: Workflow;
  workflowLibrary?: Record<string, Workflow>;
  changed: boolean;
  rewrites: MigrationRewrite[];
  issues: ValidationIssue[];
}

export interface MigrationAuditEvent {
  id: string;
  at: string;
  source: MigrationAuditSource;
  outcome: MigrationAuditOutcome;
  workflowId?: string;
  workflowName: string;
  rewrites: MigrationRewrite[];
  issues: ValidationIssue[];
  detail?: string;
}

const STORAGE_KEY = 'dingbantongshi.migration.audit.v1';
const MAX_EVENTS = 200;
const DEDUPE_WINDOW_MS = 60_000;

let memoryEvents: MigrationAuditEvent[] = [];

function storageAvailable(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function readEvents(): MigrationAuditEvent[] {
  const storage = storageAvailable();
  if (!storage) {
    return memoryEvents;
  }
  try {
    const text = storage.getItem(STORAGE_KEY);
    if (!text) {
      return [];
    }
    const parsed = JSON.parse(text) as unknown;
    return Array.isArray(parsed) ? (parsed as MigrationAuditEvent[]) : [];
  } catch {
    return [];
  }
}

function writeEvents(events: MigrationAuditEvent[]): void {
  memoryEvents = events;
  const storage = storageAvailable();
  if (!storage) {
    return;
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(events));
  } catch {
    // Audit is best-effort; in-memory history still works.
  }
}

function newId(): string {
  return `migration-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function collectRewrites(before: unknown, after: Workflow): MigrationRewrite[] {
  const nodes = (before as Workflow | undefined)?.nodes;
  if (!Array.isArray(nodes)) {
    return [];
  }
  const counts = new Map<string, MigrationRewrite>();
  const length = Math.min(nodes.length, after.nodes?.length ?? 0);
  for (let index = 0; index < length; index += 1) {
    const from = nodes[index]?.type;
    const to = after.nodes[index]?.type;
    if (typeof from !== 'string' || typeof to !== 'string' || from === to) {
      continue;
    }
    const key = `${from}\u0000${to}`;
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(key, { from, to, count: 1 });
    }
  }
  return [...counts.values()];
}

function mergePlans(main: MigrationPlan, other: MigrationPlan, workflowId: string): MigrationPlan {
  return {
    workflow: main.workflow,
    workflowLibrary: main.workflowLibrary,
    changed: main.changed || other.changed,
    rewrites: [...main.rewrites, ...other.rewrites],
    issues: [
      ...main.issues,
      ...other.issues.map((issue) => ({
        path: `/workflowLibrary/${workflowId}${issue.path}`,
        message: issue.message,
      })),
    ],
  };
}

/**
 * Computes the normalized workflow plus the exact rewrites and blocking issues
 * without mutating the input. Subflows are migrated one by one and reported
 * under their library id.
 */
export function migrationPlan(
  input: unknown,
  library?: Record<string, unknown> | null,
): MigrationPlan {
  const mainResult = migrateWorkflow(input);
  let plan: MigrationPlan = {
    workflow: mainResult.workflow,
    changed: mainResult.changed,
    rewrites: collectRewrites(input, mainResult.workflow),
    issues: mainResult.issues,
  };
  if (!library || typeof library !== 'object' || Array.isArray(library)) {
    return plan;
  }
  const migratedLibrary: Record<string, Workflow> = {};
  let libraryChanged = false;
  for (const [workflowId, value] of Object.entries(library)) {
    const result = migrateWorkflow(value);
    const subPlan: MigrationPlan = {
      workflow: result.workflow,
      changed: result.changed,
      rewrites: collectRewrites(value, result.workflow),
      issues: result.issues,
    };
    migratedLibrary[workflowId] = subPlan.workflow;
    if (subPlan.changed) {
      libraryChanged = true;
    }
    plan = mergePlans(plan, subPlan, workflowId);
  }
  plan.workflowLibrary = libraryChanged ? migratedLibrary : (library as Record<string, Workflow>);
  return plan;
}

function workflowLabel(input: unknown): string {
  if (input && typeof input === 'object') {
    const record = input as { name?: unknown; workflowId?: unknown };
    if (typeof record.name === 'string' && record.name.trim()) {
      return record.name;
    }
    if (typeof record.workflowId === 'string' && record.workflowId.trim()) {
      return record.workflowId;
    }
  }
  return t('ui.runtime.migrationCenter.unnamedWorkflow');
}

export interface MigrationAuditPayload {
  workflow?: { name?: string; workflowId?: string } | null;
  rewrites: MigrationRewrite[];
  issues: ValidationIssue[];
}

export interface RecordMigrationOptions {
  source: MigrationAuditSource;
  outcome?: MigrationAuditOutcome;
  workflowName?: string;
  workflowId?: string;
  detail?: string;
}

/** Appends one audit event, collapsing identical repeats within a minute. */
export function recordMigrationAudit(
  plan: MigrationAuditPayload,
  options: RecordMigrationOptions,
): MigrationAuditEvent | null {
  const outcome = options.outcome ?? (plan.issues.length > 0 ? 'blocked' : 'migrated');
  if (outcome === 'migrated' && plan.rewrites.length === 0) {
    return null;
  }
  if (outcome === 'blocked' && plan.issues.length === 0) {
    return null;
  }
  const workflowName = options.workflowName?.trim() || workflowLabel(plan.workflow);
  const workflowId = options.workflowId ?? plan.workflow?.workflowId;
  const signature = JSON.stringify({
    source: options.source,
    outcome,
    workflowId,
    rewrites: plan.rewrites,
    issues: plan.issues,
  });
  const events = readEvents();
  const now = Date.now();
  const duplicate = events.find(
    (event) =>
      now - new Date(event.at).getTime() < DEDUPE_WINDOW_MS &&
      JSON.stringify({
        source: event.source,
        outcome: event.outcome,
        workflowId: event.workflowId,
        rewrites: event.rewrites,
        issues: event.issues,
      }) === signature,
  );
  if (duplicate) {
    return null;
  }
  const event: MigrationAuditEvent = {
    id: newId(),
    at: new Date(now).toISOString(),
    source: options.source,
    outcome,
    workflowId,
    workflowName,
    rewrites: plan.rewrites,
    issues: plan.issues,
    detail: options.detail,
  };
  writeEvents([event, ...events].slice(0, MAX_EVENTS));
  return event;
}

export function recordMigrationPlan(
  source: MigrationAuditSource,
  plan: MigrationPlan,
  options: Omit<RecordMigrationOptions, 'source'> = {},
): MigrationAuditEvent | null {
  return recordMigrationAudit(plan, { ...options, source });
}

export function listMigrationAudit(): MigrationAuditEvent[] {
  return readEvents()
    .slice()
    .sort((left, right) => right.at.localeCompare(left.at));
}

export function clearMigrationAudit(): void {
  writeEvents([]);
}

export function migrationAuditLimit(): number {
  return MAX_EVENTS;
}
