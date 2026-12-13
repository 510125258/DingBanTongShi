import { describe, expect, it } from 'vitest';

import {
  buildWorkflowCatalog,
  buildWorkflowPrompt,
  parseGeneratedWorkflow,
} from '../../src/aiWorkflow';

const validWorkflow = {
  schemaVersion: '0.1',
  workflowId: 'ai-demo',
  name: 'AI 示例',
  variables: {},
  startNodeId: 'n1',
  nodes: [
    { id: 'n1', type: 'browser.open', params: { url: 'https://example.com' } },
    { id: 'n2', type: 'browser.wait', params: { for: 'text', text: '完成' } },
  ],
  edges: [{ from: 'n1', to: 'n2' }],
};

describe('AI workflow generation', () => {
  it('builds a compact catalog and prompt', () => {
    const catalog = buildWorkflowCatalog();
    expect(catalog.some((item) => item.type === 'browser.open')).toBe(true);
    expect(catalog.find((item) => item.type === 'browser.open')?.params).toContain('url');
    const prompt = buildWorkflowPrompt('打开网页并等待完成', catalog);
    expect(prompt.system).toContain('workflow JSON');
    expect(prompt.prompt).toContain('browser.open');
  });

  it('parses and validates a generated workflow', () => {
    const result = parseGeneratedWorkflow(
      `\`\`\`json\n${JSON.stringify({ workflow: validWorkflow, warnings: ['请补充账号'] })}\n\`\`\``,
    );
    expect(result.workflow.workflowId).toBe('ai-demo');
    expect(result.workflow.nodes).toHaveLength(2);
    expect(result.warnings).toEqual(['请补充账号']);
  });

  it('repairs missing ids and start nodes', () => {
    const result = parseGeneratedWorkflow(
      JSON.stringify({
        workflow: {
          ...validWorkflow,
          workflowId: 'bad id!',
          startNodeId: undefined,
          nodes: [{ type: 'browser.open', params: { url: 'https://example.com' } }],
          edges: [],
        },
      }),
    );
    expect(result.workflow.workflowId).toMatch(/^ai-workflow-/);
    expect(result.workflow.startNodeId).toBe('n1');
  });

  it('rejects invalid workflows', () => {
    expect(() => parseGeneratedWorkflow('{}')).toThrow('没有节点');
    expect(() =>
      parseGeneratedWorkflow(
        JSON.stringify({
          workflow: { ...validWorkflow, nodes: [{ id: 'n1', type: 'not.real' }] },
        }),
      ),
    ).toThrow('校验失败');
  });
});
