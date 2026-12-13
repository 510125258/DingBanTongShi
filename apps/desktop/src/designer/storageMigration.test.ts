import { describe, expect, it, vi } from 'vitest';

import type { WorkflowDraft, WorkspaceStore } from './model';
import {
  draftContainsRetiredAction,
  loadWorkspace,
  pruneRetiredDrafts,
  repairVariableAnswers,
} from './storage';
import { createInitialState, type QueueItem } from '../runtime/model';
import {
  migrateLegacyRuntimeState,
  pruneRetiredRuntime,
  workflowUsesRetiredNode,
} from '../runtime/storage';

function draft(id: string, actionId: string): WorkflowDraft {
  return {
    id,
    name: id,
    steps: [
      {
        id: `${id}-step`,
        actionId,
        title: '',
        answers: {},
        collapsed: false,
      },
    ],
    status: 'draft',
    version: 1,
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
  };
}

describe('retired capability migration', () => {
  it('detects and prunes drafts with retired actions and their versions', () => {
    const store: WorkspaceStore = {
      drafts: [
        draft('keep', 'browser-open'),
        draft('remove', 'word-read'),
        draft('legacy', 'excel-sort'),
      ],
      versions: {
        keep: [
          { version: 1, savedAt: '2026-12-09T00:00:00.000Z', draft: draft('keep', 'browser-open') },
          { version: 2, savedAt: '2026-12-09T00:00:00.000Z', draft: draft('keep', 'pdf-merge') },
        ],
        remove: [
          { version: 1, savedAt: '2026-12-09T00:00:00.000Z', draft: draft('remove', 'word-read') },
        ],
      },
    };
    expect(draftContainsRetiredAction(draft('x', 'ppt-create'))).toBe(true);
    expect(draftContainsRetiredAction(draft('x', 'ocr-invoice'))).toBe(true);
    expect(draftContainsRetiredAction(draft('x', 'ocr-recognize'))).toBe(true);
    expect(draftContainsRetiredAction(draft('x', 'excel-filter'))).toBe(true);
    expect(draftContainsRetiredAction(draft('x', 'excel-sort'))).toBe(true);
    expect(draftContainsRetiredAction(draft('x', 'excel-delete-rows'))).toBe(true);
    expect(draftContainsRetiredAction(draft('x', 'excel-update'))).toBe(true);
    expect(draftContainsRetiredAction(draft('x', 'qr-decode'))).toBe(false);
    expect(draftContainsRetiredAction(draft('x', 'excel-read'))).toBe(false);
    const pruned = pruneRetiredDrafts(store);
    expect(pruned.drafts.map((item) => item.id)).toEqual(['keep']);
    expect(pruned.versions.keep).toHaveLength(1);
    expect(pruned.versions.remove).toBeUndefined();
  });

  it('drops variable text from plugin and connector catalog answers', () => {
    const broken: WorkflowDraft = draft('plugin', 'plugin-action');
    broken.steps[0]!.answers = {
      pluginId: '{{excel_1}} {{tableResult_2}}',
      actionId: '{{excel_1}} {{tableResult_2}}',
      input: '{{excel_1}} {{tableResult_2}}',
    };
    const repaired = repairVariableAnswers(broken);
    expect(repaired.steps[0]!.answers).toEqual({ pluginId: '', actionId: '', input: '' });

    const validJson: WorkflowDraft = draft('plugin-json', 'plugin-action');
    validJson.steps[0]!.answers = {
      pluginId: 'acme.invoice',
      actionId: 'createInvoice',
      input: '{"count":"{{count}}"}',
    };
    expect(repairVariableAnswers(validJson)).toEqual(validJson);

    const connector: WorkflowDraft = draft('connector', 'integration-connector');
    connector.steps[0]!.answers = {
      connectorId: '{{connector}}',
      operationId: 'list',
      input: '{"limit":20}',
    };
    expect(repairVariableAnswers(connector).steps[0]!.answers).toEqual({
      connectorId: '{{connector}}',
      operationId: 'list',
      input: '{"limit":20}',
    });

    const dynamicInput: WorkflowDraft = draft('plugin-input', 'plugin-action');
    dynamicInput.steps[0]!.answers = {
      pluginId: '{{plugin}}',
      actionId: '{{action}}',
      input: '{{inputJson}}',
    };
    expect(repairVariableAnswers(dynamicInput)).toEqual(dynamicInput);
  });

  it('keeps every draft when one draft is malformed', () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    const good: WorkflowDraft = {
      ...draft('good', 'excel-read'),
      steps: [
        {
          id: 'good-read',
          actionId: 'excel-read',
          title: '读取 Excel',
          answers: { path: 'orders.xlsx' },
          collapsed: false,
        },
        {
          id: 'good-filter',
          actionId: 'data-filter',
          title: '筛选表格',
          answers: { table: '{{excel_1}}', columnIndex: '0', compare: 'equals', value: 'A-1' },
          collapsed: false,
        },
      ],
    };
    const bad: WorkflowDraft = {
      ...draft('bad', 'unknown-action'),
      steps: [
        {
          id: 'bad-step',
          actionId: 'unknown-action',
          title: '',
          answers: {},
          collapsed: false,
        },
      ],
    };
    storage.set(
      'dingbantongshi.designer.workspace.v1',
      JSON.stringify({ drafts: [good, bad], versions: {} }),
    );

    const loaded = loadWorkspace();

    expect(loaded.drafts.map((item) => item.id)).toEqual(['good', 'bad']);
    expect(loaded.drafts[0]?.steps[1]?.actionId).toBe('data-filter');
    expect(
      JSON.parse(storage.get('dingbantongshi.designer.workspace.v1') ?? '{}').drafts,
    ).toHaveLength(2);
    vi.unstubAllGlobals();
  });

  it('quarantines tasks with retired nodes and clears queued or running items', () => {
    expect(workflowUsesRetiredNode({ nodes: [{ type: 'data.pdf.extract' }] })).toBe(true);
    expect(workflowUsesRetiredNode({ nodes: [{ type: 'ocr.recognize' }] })).toBe(true);
    expect(workflowUsesRetiredNode({ nodes: [{ type: 'ocr.extractFields' }] })).toBe(true);
    expect(workflowUsesRetiredNode({ nodes: [{ type: 'data.excel.filter' }] })).toBe(true);
    expect(workflowUsesRetiredNode({ nodes: [{ type: 'data.excel.sort' }] })).toBe(true);
    expect(workflowUsesRetiredNode({ nodes: [{ type: 'data.excel.deleteRows' }] })).toBe(true);
    expect(workflowUsesRetiredNode({ nodes: [{ type: 'data.excel.update' }] })).toBe(true);
    expect(workflowUsesRetiredNode({ nodes: [{ type: 'data.qr.decode' }] })).toBe(false);
    expect(workflowUsesRetiredNode({ nodes: [{ type: 'data.excel.read' }] })).toBe(false);

    const state = createInitialState();
    const task = {
      id: 'task-doc',
      draftId: 'd',
      name: 'doc',
      workflow: { nodes: [{ id: 'n1', type: 'data.word.replace' }] },
      schedule: { type: 'manual' },
      enabled: true,
      nextRunAt: null,
      createdAt: '',
      updatedAt: '',
    };
    const keepTask = {
      ...task,
      id: 'task-keep',
      workflow: { nodes: [{ id: 'n1', type: 'browser.open' }] },
    };
    const queueItem = {
      id: 'q1',
      taskId: 'custom',
      taskName: 'inline',
      trigger: 'manual',
      requestedAt: '',
      workflow: { nodes: [{ id: 'n1', type: 'data.ppt.create' }] },
    } as unknown as QueueItem;
    const pruned = pruneRetiredRuntime({
      ...state,
      tasks: [task, keepTask] as never,
      queue: [queueItem],
      running: [queueItem],
    });
    expect(pruned.tasks.map((item) => item.id)).toEqual(['task-doc', 'task-keep']);
    expect(pruned.tasks[0]?.enabled).toBe(false);
    expect(pruned.tasks[0]?.migrationIssues?.length).toBeGreaterThan(0);
    expect(pruned.tasks[1]?.enabled).toBe(true);
    expect(pruned.queue).toEqual([]);
    expect(pruned.running).toEqual([]);
  });

  it('migrates legacy QR decode nodes to the data category', () => {
    const state = createInitialState();
    const workflow = {
      schemaVersion: 1 as const,
      workflowId: 'w',
      name: 'w',
      nodes: [{ id: 'n1', type: 'ocr.qrDecode' }],
    };
    const task = {
      id: 'task-qr',
      draftId: 'd',
      name: 'qr',
      workflow,
      schedule: { type: 'manual' },
      enabled: true,
      nextRunAt: null,
      createdAt: '',
      updatedAt: '',
    };
    const migrated = migrateLegacyRuntimeState({
      ...state,
      tasks: [task] as never,
      queue: [],
      running: [],
    });
    expect(migrated.tasks[0]?.workflow.nodes[0]?.type).toBe('data.qr.decode');
    expect(pruneRetiredRuntime(migrated).tasks).toHaveLength(1);
  });
});
