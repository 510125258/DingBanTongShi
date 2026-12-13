import { describe, expect, it } from 'vitest';

import { migrateWorkflow, nodeLifecycle, validateWorkflow, type Workflow } from '../src/index';

function workflow(type: string): Workflow {
  return {
    schemaVersion: '0.1',
    workflowId: 'migration-test',
    name: 'migration test',
    startNodeId: 'n1',
    nodes: [{ id: 'n1', type, params: { path: 'C:/tmp/qr.png' } }],
    edges: [],
  };
}

describe('workflow migration', () => {
  it('rewrites the retired QR node without mutating the input', () => {
    const input = workflow('ocr.qrDecode');
    const result = migrateWorkflow(input);

    expect(result.changed).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.workflow.nodes[0]?.type).toBe('data.qr.decode');
    expect(input.nodes[0]?.type).toBe('ocr.qrDecode');
    expect(validateWorkflow(result.workflow).valid).toBe(true);
  });

  it('rewrites the common delay node as logic.wait', () => {
    const input = workflow('common.delay');
    input.nodes[0] = { id: 'n1', type: 'common.delay', params: { ms: 1500 } };
    const result = migrateWorkflow(input);

    expect(result.changed).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.workflow.nodes[0]?.type).toBe('logic.wait');
    expect(result.workflow.nodes[0]?.params).toEqual({ ms: 1500 });
    expect(validateWorkflow(result.workflow).valid).toBe(true);
  });

  it('reports retired nodes that have no automatic replacement', () => {
    const result = migrateWorkflow(workflow('data.pdf.extract'));
    expect(result.changed).toBe(false);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]?.path).toBe('/nodes/0/type');
    expect(result.issues[0]?.message).toContain('专业软件');
  });

  it('reports legacy document prefixes', () => {
    const result = migrateWorkflow(workflow('data.word.replace'));
    expect(result.issues).toHaveLength(1);
  });

  it('leaves unknown node types untouched', () => {
    const result = migrateWorkflow(workflow('custom.futureNode'));
    expect(result.changed).toBe(false);
    expect(result.issues).toEqual([]);
    expect(result.workflow.nodes[0]?.type).toBe('custom.futureNode');
  });

  it('exposes lifecycle metadata', () => {
    expect(nodeLifecycle('ocr.qrDecode')?.replacement).toBe('data.qr.decode');
    expect(nodeLifecycle('data.ppt.create')?.status).toBe('retired');
    expect(nodeLifecycle('browser.open')).toBeUndefined();
  });
});
