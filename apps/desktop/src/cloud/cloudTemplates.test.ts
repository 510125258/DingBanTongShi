import { describe, expect, it } from 'vitest';

import type { OrgContent } from './cloudClient';
import { parseCloudTemplate } from './cloudTemplates';

function content(payload: unknown, tenantId: string | null = 'tenant-1'): OrgContent {
  return {
    id: 'content-1',
    tenantId,
    name: '示例模板',
    type: 'template',
    version: '1.2.0',
    publishedAt: '2026-12-09T00:00:00.000Z',
    payload,
  };
}

const workflow = {
  schemaVersion: '0.1',
  workflowId: 'wf-template',
  name: '模板流程',
  startNodeId: 'wait',
  nodes: [{ id: 'wait', type: 'logic.wait', params: { ms: 1 } }],
  edges: [],
};

describe('cloud templates', () => {
  it('parses a signed-content template payload', () => {
    const parsed = parseCloudTemplate(
      content({
        kind: 'dingbantongshi.template.v1',
        name: '订单模板',
        summary: '下载订单',
        icon: '🧾',
        estimate: '3 分钟',
        workflow,
      }),
    );

    expect(parsed).toMatchObject({
      id: 'content-1',
      name: '订单模板',
      summary: '下载订单',
      icon: '🧾',
      estimate: '3 分钟',
      version: '1.2.0',
      official: false,
    });
    expect(parsed?.workflow.workflowId).toBe('wf-template');
  });

  it('accepts a raw workflow payload and marks official content', () => {
    const parsed = parseCloudTemplate(content({ ...workflow, kind: undefined }, null));
    expect(parsed?.official).toBe(true);
    expect(parsed?.workflow.nodes).toHaveLength(1);
  });

  it('rejects non-templates and invalid workflows', () => {
    expect(parseCloudTemplate({ ...content({}), type: 'workflow' })).toBeNull();
    expect(parseCloudTemplate(content({ kind: 'dingbantongshi.template.v1' }))).toBeNull();
    expect(
      parseCloudTemplate(
        content({
          kind: 'dingbantongshi.template.v1',
          workflow: { schemaVersion: '0.1', workflowId: 'bad', nodes: [] },
        }),
      ),
    ).toBeNull();
  });
});
