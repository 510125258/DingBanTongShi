import {
  cloneDraft,
  syncWriteTableSources,
  type DraftVersion,
  type WorkflowDraft,
  type WorkspaceStore,
} from './model';
import { t } from '../i18n';
import { recordMigrationAudit } from '../runtime/migrationAudit';

const STORAGE_KEY = 'dingbantongshi.designer.workspace.v1';

const RETIRED_DOCUMENT_ACTION_PREFIXES = ['pdf-', 'word-', 'ppt-'];
const RETIRED_OCR_ACTIONS = new Set(['ocr-invoice', 'ocr-recognize']);
const RETIRED_TABLE_ACTIONS = new Set([
  'excel-filter',
  'excel-sort',
  'excel-delete-rows',
  'excel-update',
]);

export function retiredActionsInDraft(draft: Pick<WorkflowDraft, 'steps'>): string[] {
  return draft.steps
    .map((step) => step.actionId)
    .filter(
      (actionId) =>
        RETIRED_OCR_ACTIONS.has(actionId) ||
        RETIRED_TABLE_ACTIONS.has(actionId) ||
        RETIRED_DOCUMENT_ACTION_PREFIXES.some((prefix) => actionId.startsWith(prefix)),
    );
}

export function draftContainsRetiredAction(draft: Pick<WorkflowDraft, 'steps'>): boolean {
  return retiredActionsInDraft(draft).length > 0;
}

const CATALOG_SELECTOR_KEYS: Record<string, string[]> = {
  'plugin-action': ['pluginId', 'actionId'],
  'integration-connector': ['connectorId', 'operationId'],
  'subflow-run': ['workflowId'],
};
const SINGLE_VARIABLE = /^\{\{[^}]+\}\}$/;
const VARIABLE_TOKEN = /\{\{[^}]+\}\}/g;

/**
 * The old title-row picker appended variables into every field, including
 * plugin/connector catalog selectors and their JSON input. A single variable
 * can still resolve at runtime, but concatenated picks cannot, so drop those.
 */
export function repairVariableAnswers(draft: WorkflowDraft): WorkflowDraft {
  let changed = false;
  const steps = draft.steps.map((step) => {
    const selectorKeys = CATALOG_SELECTOR_KEYS[step.actionId];
    if (!selectorKeys) return step;
    const answers = { ...step.answers };
    let stepChanged = false;
    for (const key of selectorKeys) {
      const raw = answers[key];
      if (raw?.includes('{{') && !SINGLE_VARIABLE.test(raw.trim())) {
        answers[key] = '';
        stepChanged = true;
      }
    }
    if (answers.input) {
      const tokens = answers.input.match(VARIABLE_TOKEN) ?? [];
      const remainder = answers.input.replace(VARIABLE_TOKEN, '').trim();
      if (tokens.length > 1 && !remainder) {
        answers.input = '';
        stepChanged = true;
      }
    }
    if (!stepChanged) return step;
    changed = true;
    return { ...step, answers };
  });
  return changed ? { ...draft, steps } : draft;
}

export function pruneRetiredDrafts(store: WorkspaceStore): WorkspaceStore {
  const removed = new Set(
    store.drafts.filter((draft) => draftContainsRetiredAction(draft)).map((draft) => draft.id),
  );
  const drafts = store.drafts.filter((draft) => !removed.has(draft.id));
  const versions: WorkspaceStore['versions'] = {};
  for (const [draftId, snapshots] of Object.entries(store.versions)) {
    if (removed.has(draftId)) continue;
    const kept = snapshots.filter((snapshot) => !draftContainsRetiredAction(snapshot.draft));
    if (kept.length > 0) versions[draftId] = kept;
  }
  return { drafts, versions };
}

function emptyStore(): WorkspaceStore {
  return { drafts: [], versions: {} };
}

function storageAvailable(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

export function loadWorkspace(): WorkspaceStore {
  const storage = storageAvailable();
  if (!storage) {
    return emptyStore();
  }

  let original: WorkspaceStore;
  try {
    const text = storage.getItem(STORAGE_KEY);
    if (!text) {
      return emptyStore();
    }
    const parsed = JSON.parse(text) as Partial<WorkspaceStore>;
    original = {
      drafts: Array.isArray(parsed.drafts) ? parsed.drafts : [],
      versions: parsed.versions && typeof parsed.versions === 'object' ? parsed.versions : {},
    };
  } catch {
    return emptyStore();
  }

  // Normalization and pruning must never wipe the workspace: a malformed draft
  // is kept as-is and the remaining drafts still load.
  const syncedDrafts = original.drafts.map((draft) => {
    try {
      return syncWriteTableSources(repairVariableAnswers(draft));
    } catch {
      return draft;
    }
  });
  let store: WorkspaceStore;
  try {
    store = pruneRetiredDrafts({ drafts: syncedDrafts, versions: original.versions });
  } catch {
    store = { drafts: syncedDrafts, versions: original.versions };
  }

  try {
    for (const draft of original.drafts) {
      const actions = Array.from(new Set(retiredActionsInDraft(draft)));
      if (actions.length === 0) {
        continue;
      }
      recordMigrationAudit(
        {
          workflow: { name: draft.name },
          rewrites: [],
          issues: [
            {
              path: '/steps',
              message: t('ui.runtime.migrationCenter.retiredActions', {
                actions: actions.join(', '),
              }),
            },
          ],
        },
        { source: 'startup', outcome: 'removed' },
      );
    }
  } catch {
    // Audit is best-effort and must not block loading the workspace.
  }
  if (JSON.stringify(store) !== JSON.stringify(original)) {
    saveWorkspace(store);
  }
  return store;
}

export function saveWorkspace(store: WorkspaceStore): void {
  const storage = storageAvailable();
  if (!storage) {
    return;
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Local storage can be unavailable or full; the in-memory state still works.
  }
}

export function upsertDraft(store: WorkspaceStore, draft: WorkflowDraft): WorkspaceStore {
  const next = { ...draft, updatedAt: new Date().toISOString() };
  const index = store.drafts.findIndex((item) => item.id === draft.id);
  const drafts = [...store.drafts];

  if (index >= 0) {
    drafts[index] = next;
  } else {
    drafts.unshift(next);
  }

  return { ...store, drafts };
}

export function publishDraft(store: WorkspaceStore, draft: WorkflowDraft): WorkspaceStore {
  const version = draft.version + 1;
  const published: WorkflowDraft = {
    ...draft,
    status: 'enabled',
    version,
    updatedAt: new Date().toISOString(),
  };
  const snapshot: DraftVersion = {
    version,
    savedAt: new Date().toISOString(),
    draft: cloneDraft(published),
  };
  const versions = {
    ...store.versions,
    [draft.id]: [snapshot, ...(store.versions[draft.id] ?? [])],
  };

  return upsertDraft({ ...store, versions }, published);
}

export function rollbackDraft(
  store: WorkspaceStore,
  draftId: string,
  version: number,
): WorkspaceStore {
  const snapshot = (store.versions[draftId] ?? []).find((item) => item.version === version);
  if (!snapshot) {
    return store;
  }

  return publishDraft(store, {
    ...cloneDraft(snapshot.draft),
    version: snapshot.version,
    status: 'draft',
  });
}

export function deleteDraft(store: WorkspaceStore, draftId: string): WorkspaceStore {
  const versions = { ...store.versions };
  delete versions[draftId];
  return {
    drafts: store.drafts.filter((draft) => draft.id !== draftId),
    versions,
  };
}

export function versionsFor(store: WorkspaceStore, draftId: string): DraftVersion[] {
  return store.versions[draftId] ?? [];
}
