import { beforeEach, describe, expect, it } from 'vitest';

import {
  clearMigrationAudit,
  listMigrationAudit,
  migrationPlan,
  recordMigrationAudit,
  recordMigrationPlan,
} from './migrationAudit';

function workflow(id: string, types: string[]) {
  return {
    schemaVersion: 1 as const,
    workflowId: id,
    name: `流程 ${id}`,
    nodes: types.map((type, index) => ({ id: `n${index + 1}`, type })),
  };
}

describe('migrationPlan', () => {
  it('reports legacy node rewrites without mutating the input', () => {
    const input = workflow('w1', ['ocr.qrDecode', 'browser.open', 'ocr.qrDecode']);
    const plan = migrationPlan(input);

    expect(plan.changed).toBe(true);
    expect(plan.workflow.nodes.map((node) => node.type)).toEqual([
      'data.qr.decode',
      'browser.open',
      'data.qr.decode',
    ]);
    expect(plan.rewrites).toEqual([{ from: 'ocr.qrDecode', to: 'data.qr.decode', count: 2 }]);
    expect(plan.issues).toEqual([]);
    expect(input.nodes[0]?.type).toBe('ocr.qrDecode');
  });

  it('reports retired nodes as blocking issues', () => {
    const plan = migrationPlan(workflow('w2', ['data.pdf.extract', 'browser.open']));

    expect(plan.changed).toBe(false);
    expect(plan.issues).toHaveLength(1);
    expect(plan.issues[0]?.path).toBe('/nodes/0/type');
  });

  it('migrates subflows and namespaces their issue paths', () => {
    const plan = migrationPlan(workflow('main', ['browser.open']), {
      sub: workflow('sub', ['ocr.qrDecode', 'data.word.read']),
    });

    expect(plan.changed).toBe(true);
    expect(plan.workflowLibrary?.sub?.nodes[0]?.type).toBe('data.qr.decode');
    expect(plan.rewrites).toEqual([{ from: 'ocr.qrDecode', to: 'data.qr.decode', count: 1 }]);
    expect(plan.issues[0]?.path).toBe('/workflowLibrary/sub/nodes/1/type');
  });
});

describe('migration audit', () => {
  beforeEach(() => {
    clearMigrationAudit();
  });

  it('records migrated and blocked outcomes and lists newest first', () => {
    const migrated = migrationPlan(workflow('w1', ['ocr.qrDecode']));
    const blocked = migrationPlan(workflow('w2', ['ocr.recognize']));

    expect(recordMigrationPlan('startup', migrated)).not.toBeNull();
    expect(recordMigrationPlan('package-import', blocked)).not.toBeNull();

    const events = listMigrationAudit();
    expect(events).toHaveLength(2);
    expect(events[0]?.outcome).toBe('blocked');
    expect(events[1]?.outcome).toBe('migrated');
    expect(events[1]?.rewrites).toEqual([{ from: 'ocr.qrDecode', to: 'data.qr.decode', count: 1 }]);
  });

  it('ignores no-op migrations and deduplicates identical events', () => {
    const unchanged = migrationPlan(workflow('w1', ['browser.open']));
    expect(recordMigrationPlan('cloud-template', unchanged)).toBeNull();

    const migrated = migrationPlan(workflow('w1', ['ocr.qrDecode']));
    expect(recordMigrationPlan('cloud-template', migrated)).not.toBeNull();
    expect(recordMigrationPlan('cloud-template', migrated)).toBeNull();
    expect(listMigrationAudit()).toHaveLength(1);
  });

  it('keeps cleanup events even without rewrites', () => {
    const blocked = migrationPlan(workflow('w1', ['data.ppt.create']));
    recordMigrationAudit(
      { workflow: { name: '旧草稿' }, rewrites: [], issues: blocked.issues },
      { source: 'startup', outcome: 'removed' },
    );

    const events = listMigrationAudit();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ outcome: 'removed', workflowName: '旧草稿' });
  });
});
