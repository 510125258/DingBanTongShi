import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  isSupportedSchemaVersion,
  NODE_DEFINITIONS,
  NODE_TYPES,
  parseWorkflowJson,
  validateWorkflow,
  WORKFLOW_SCHEMA_VERSION,
} from '../src/index';

const baseWorkflow = {
  schemaVersion: WORKFLOW_SCHEMA_VERSION,
  workflowId: 'sample-browser-download',
  name: '示例：下载文件',
  description: '打开网页、点击下载并保存到指定目录。',
  metadata: {
    platform: 'windows',
    tags: ['示例', '浏览器'],
    templateId: 'sample-browser-download',
  },
  variables: {
    downloadDir: {
      type: 'string',
      value: 'C:/DingBanTongShi/Downloads',
    },
    amount: {
      type: 'number',
      value: 100,
    },
    flag: {
      type: 'boolean',
      value: true,
    },
  },
  startNodeId: 'n1',
  nodes: [
    {
      id: 'n1',
      type: 'browser.open',
      title: '打开网页',
      params: { url: 'https://example.com' },
    },
    {
      id: 'n2',
      type: 'browser.click',
      title: '点击下载',
      params: { target: '下载' },
      retry: 2,
      timeoutMs: 15000,
    },
    {
      id: 'n3',
      type: 'browser.download',
      title: '保存文件',
      params: { saveTo: '{{downloadDir}}' },
    },
  ],
  edges: [
    { from: 'n1', to: 'n2' },
    { from: 'n2', to: 'n3' },
  ],
};

describe('validateWorkflow', () => {
  it('accepts a valid workflow', () => {
    const result = validateWorkflow(baseWorkflow);

    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it('rejects a workflow without a name', () => {
    const { name: _name, ...withoutName } = baseWorkflow;
    const result = validateWorkflow(withoutName);

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes('name'))).toBe(true);
  });

  it('rejects an unknown schema version', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      schemaVersion: '9.9',
    });

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes('0.1'))).toBe(true);
  });

  it('rejects an unknown node type', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      nodes: [{ id: 'n1', type: 'unknown.action' }],
      edges: [],
    });

    expect(result.valid).toBe(false);
    expect(
      result.issues.some(
        (issue) => issue.path === '/nodes/0/type' && issue.message.includes('unknown node type'),
      ),
    ).toBe(true);
  });

  it('rejects a missing required node parameter', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      nodes: [{ id: 'n1', type: 'browser.open', params: {} }],
      edges: [],
    });

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.path === '/nodes/0/params/url')).toBe(true);
  });

  it('rejects an unknown node parameter', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      nodes: [
        {
          id: 'n1',
          type: 'browser.open',
          params: { url: 'https://example.com', typo: true },
        },
      ],
      edges: [],
    });

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.path === '/nodes/0/params/typo')).toBe(true);
  });

  it('rejects duplicate node ids', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      nodes: [
        { id: 'n1', type: 'browser.open', params: { url: 'https://example.com' } },
        { id: 'n1', type: 'browser.click', params: { target: '下载' } },
      ],
      edges: [],
    });

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes('duplicate node id'))).toBe(true);
  });

  it('rejects edges that reference unknown nodes', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      edges: [{ from: 'n1', to: 'missing' }],
    });

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes('unknown node: missing'))).toBe(
      true,
    );
  });

  it('rejects duplicate edges', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      edges: [
        { from: 'n1', to: 'n2' },
        { from: 'n1', to: 'n2' },
      ],
    });

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes('duplicate edge'))).toBe(true);
  });

  it('accepts a forEach node with a body', () => {
    const result = validateWorkflow({
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      workflowId: 'loop',
      name: 'loop',
      variables: { orders: { type: 'table', value: [['A-1']] } },
      nodes: [
        {
          id: 'n1',
          type: 'logic.forEach',
          params: { items: '{{orders}}', itemVariable: 'row' },
          body: ['n2'],
        },
        {
          id: 'n2',
          type: 'browser.type',
          params: { target: '#order', value: '{{row_1}}' },
        },
      ],
    });

    expect(result.issues).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('rejects a body on a non-loop node', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      nodes: [
        { id: 'n1', type: 'browser.open', params: { url: 'https://example.com' }, body: ['n2'] },
      ],
    });

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes('only logic.forEach'))).toBe(true);
  });

  it('rejects a body that references an unknown node', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      nodes: [
        {
          id: 'n1',
          type: 'logic.forEach',
          params: { items: '{{orders}}' },
          body: ['missing'],
        },
      ],
      edges: [],
    });

    expect(result.valid).toBe(false);
    expect(
      result.issues.some((issue) => issue.message.includes('body references unknown node')),
    ).toBe(true);
  });

  it('accepts try, catch and finally bodies', () => {
    const result = validateWorkflow({
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      workflowId: 'try-bodies',
      name: 'try bodies',
      nodes: [
        {
          id: 'n1',
          type: 'logic.try',
          body: ['n2'],
          catchBody: ['n3'],
          finallyBody: ['n4'],
        },
        { id: 'n2', type: 'browser.open', params: { url: 'https://example.com' } },
        { id: 'n3', type: 'browser.open', params: { url: 'https://example.com/error' } },
        { id: 'n4', type: 'logic.wait', params: { ms: 10 } },
      ],
    });

    expect(result.issues).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('rejects catchBody on a node that is not logic.try', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      nodes: [
        {
          id: 'n1',
          type: 'logic.forEach',
          params: { items: '{{orders}}' },
          catchBody: ['n2'],
        },
        { id: 'n2', type: 'logic.wait', params: { ms: 1 } },
      ],
    });

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.path.includes('/catchBody'))).toBe(true);
  });

  it('rejects a node that belongs to two loop bodies', () => {
    const result = validateWorkflow({
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      workflowId: 'double-body',
      name: 'double body',
      variables: { orders: { type: 'table', value: [['A-1']] } },
      nodes: [
        { id: 'n1', type: 'logic.forEach', params: { items: '{{orders}}' }, body: ['n3'] },
        { id: 'n2', type: 'logic.forEach', params: { items: '{{orders}}' }, body: ['n3'] },
        { id: 'n3', type: 'logic.wait', params: { ms: 1 } },
      ],
    });

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes('already in the body'))).toBe(true);
  });

  it('rejects an unknown start node', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      startNodeId: 'missing',
    });

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.path === '/startNodeId')).toBe(true);
  });

  it('rejects retry values above the limit', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      nodes: [
        {
          id: 'n1',
          type: 'browser.open',
          params: { url: 'https://example.com' },
          retry: 11,
        },
      ],
      edges: [],
    });

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.path === '/nodes/0/retry')).toBe(true);
  });

  it('rejects invalid error actions', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      nodes: [
        {
          id: 'n1',
          type: 'browser.open',
          params: { url: 'https://example.com' },
          onError: 'explode',
        },
      ],
      edges: [],
    });

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.path === '/nodes/0/onError')).toBe(true);
  });

  it('rejects an invalid variable type', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      variables: {
        orderId: { type: 'uuid' },
      },
    });

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.path.includes('/variables/orderId/type'))).toBe(
      true,
    );
  });

  it('rejects a number variable with a string value', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      variables: {
        amount: { type: 'number', value: '100' },
      },
    });

    expect(result.valid).toBe(false);
    expect(
      result.issues.some(
        (issue) =>
          issue.path.includes('/variables/amount') &&
          issue.message.toLowerCase().includes('number'),
      ),
    ).toBe(true);
  });

  it('requires a value for secretRef variables', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      variables: {
        bankPassword: { type: 'secretRef' },
      },
    });

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes('value'))).toBe(true);
  });

  it('rejects undefined variable references in parameters', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      nodes: [
        {
          id: 'n1',
          type: 'browser.download',
          params: { saveTo: '{{missing}}/orders' },
        },
      ],
      edges: [],
    });

    expect(result.valid).toBe(false);
    expect(
      result.issues.some(
        (issue) =>
          issue.path === '/nodes/0/params/saveTo' &&
          issue.message.includes('undefined variable: missing'),
      ),
    ).toBe(true);
  });

  it('rejects malformed variable references', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      nodes: [
        {
          id: 'n1',
          type: 'browser.download',
          params: { saveTo: '{{bad-name}}/orders' },
        },
      ],
      edges: [],
    });

    expect(result.valid).toBe(false);
    expect(
      result.issues.some((issue) => issue.message.includes('malformed variable reference')),
    ).toBe(true);
  });

  it('accepts a valid condition with variables and operators', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      nodes: [
        ...baseWorkflow.nodes,
        {
          id: 'n4',
          type: 'logic.if',
          params: { condition: '{{amount}} > 100 && {{flag}} == true' },
        },
      ],
      edges: [...baseWorkflow.edges, { from: 'n3', to: 'n4' }],
    });

    expect(result.valid).toBe(true);
  });

  it('rejects unbalanced parentheses in a condition', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      nodes: [
        ...baseWorkflow.nodes,
        {
          id: 'n4',
          type: 'logic.if',
          params: { condition: '({{amount}} > 100' },
        },
      ],
      edges: [...baseWorkflow.edges, { from: 'n3', to: 'n4' }],
    });

    expect(result.valid).toBe(false);
    expect(
      result.issues.some(
        (issue) =>
          issue.path === '/nodes/3/params/condition' &&
          issue.message.includes('unbalanced parentheses'),
      ),
    ).toBe(true);
  });

  it('rejects a condition without an operator or variable', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      nodes: [
        {
          id: 'n1',
          type: 'logic.if',
          params: { condition: 'foo' },
        },
      ],
      edges: [],
    });

    expect(result.valid).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes('condition must contain'))).toBe(
      true,
    );
  });

  it('rejects undefined variables in edge conditions', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      edges: [...baseWorkflow.edges, { from: 'n2', to: 'n3', condition: '{{missing}} > 1' }],
    });

    expect(result.valid).toBe(false);
    expect(
      result.issues.some(
        (issue) =>
          issue.path === '/edges/2/condition' &&
          issue.message.includes('undefined variable: missing'),
      ),
    ).toBe(true);
  });

  it('allows internal built-in variables in edge conditions', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      nodes: [
        {
          id: 'n1',
          type: 'logic.if',
          params: { condition: '1 == 1' },
        },
      ],
      startNodeId: 'n1',
      edges: [{ from: 'n1', to: 'n1', condition: '{{__lastCondition}} == true' }],
    });

    expect(result.issues.some((issue) => issue.message.includes('__lastCondition'))).toBe(false);
  });

  it('accepts a switch with cases and rejects an empty case list', () => {
    const valid = validateWorkflow({
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      workflowId: 'switch',
      name: 'switch',
      variables: { status: { type: 'string', value: '待付款' } },
      nodes: [
        {
          id: 'n1',
          type: 'logic.switch',
          params: { expression: '{{status}}', cases: ['已付款', '待付款'] },
        },
      ],
    });
    const invalid = validateWorkflow({
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      workflowId: 'switch-empty',
      name: 'switch empty',
      nodes: [{ id: 'n1', type: 'logic.switch', params: { expression: '{{status}}', cases: [] } }],
    });

    expect(valid.valid).toBe(true);
    expect(invalid.valid).toBe(false);
    expect(invalid.issues.some((issue) => issue.path.includes('/cases'))).toBe(true);
  });

  it('requires either ms or until for logic.wait', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      nodes: [{ id: 'n1', type: 'logic.wait', params: {} }],
      edges: [],
    });

    expect(result.valid).toBe(false);
  });

  it('accepts logic.wait with ms', () => {
    const result = validateWorkflow({
      ...baseWorkflow,
      nodes: [{ id: 'n1', type: 'logic.wait', params: { ms: 1000 } }],
      edges: [],
    });

    expect(result.valid).toBe(true);
  });
});

describe('parseWorkflowJson', () => {
  it('parses and validates JSON text', () => {
    const result = parseWorkflowJson(JSON.stringify(baseWorkflow));

    expect(result.valid).toBe(true);
  });

  it('reports invalid JSON', () => {
    const result = parseWorkflowJson('{');

    expect(result.valid).toBe(false);
    expect(result.issues[0]?.path).toBe('/');
    expect(result.issues[0]?.message).toContain('invalid JSON');
  });
});

describe('schema version', () => {
  it('accepts the current version', () => {
    expect(isSupportedSchemaVersion(WORKFLOW_SCHEMA_VERSION)).toBe(true);
  });

  it('rejects other versions', () => {
    expect(isSupportedSchemaVersion('9.9')).toBe(false);
  });
});

describe('node definitions', () => {
  it('defines all v0 node types', () => {
    expect(NODE_TYPES).toHaveLength(258);
  });

  it('keeps definition keys, types, and categories consistent', () => {
    for (const [key, definition] of Object.entries(NODE_DEFINITIONS)) {
      expect(definition.type).toBe(key);
      expect(definition.type.startsWith(`${definition.category}.`)).toBe(true);
      expect(definition.title.length).toBeGreaterThan(0);
      expect(definition.paramsSchema).toBeTruthy();
    }
  });

  it('validates the full example and covers every node type', () => {
    const fullWorkflow = JSON.parse(
      readFileSync(new URL('../examples/full.json', import.meta.url), 'utf8'),
    ) as { nodes: Array<{ type: string }> };

    const result = validateWorkflow(fullWorkflow);
    expect(result.issues).toEqual([]);
    expect(result.valid).toBe(true);

    const usedTypes = new Set(fullWorkflow.nodes.map((node) => node.type));
    expect(usedTypes.size).toBe(NODE_TYPES.length);
    for (const type of NODE_TYPES) {
      expect(usedTypes.has(type)).toBe(true);
    }
  });
});
