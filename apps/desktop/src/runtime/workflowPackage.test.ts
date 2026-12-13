import { describe, expect, it } from 'vitest';

import type { Workflow } from '@dingbantongshi/workflow-schema';

import type { LocalTask } from './model';
import {
  buildWorkflowPackage,
  packageFileName,
  parseWorkflowPackage,
  WORKFLOW_PACKAGE_FORMAT,
} from './workflowPackage';

function workflow(workflowId: string, name: string): Workflow {
  return {
    schemaVersion: '0.1',
    workflowId,
    name,
    variables: {},
    startNodeId: 'n1',
    nodes: [{ id: 'n1', type: 'browser.open', params: { url: 'https://example.com' } }],
    edges: [],
  };
}

function task(id: string, item: Workflow): LocalTask {
  return {
    id,
    draftId: `draft-${id}`,
    name: item.name,
    workflow: item,
    schedule: { type: 'manual' },
    enabled: true,
    nextRunAt: null,
    createdAt: '2026-12-08T00:00:00.000Z',
    updatedAt: '2026-12-08T00:00:00.000Z',
  };
}

describe('workflow package', () => {
  it('exports referenced subflows', () => {
    const main = workflow('main', '主流程');
    main.nodes.push({
      id: 'n2',
      type: 'logic.subflow',
      params: { workflowId: 'sub' },
    });
    const sub = workflow('sub', '子流程');
    const pkg = buildWorkflowPackage(task('a', main), [
      task('a', main),
      task('b', sub),
      task('c', workflow('other', '其他')),
    ]);

    expect(pkg.format).toBe(WORKFLOW_PACKAGE_FORMAT);
    expect(Object.keys(pkg.workflowLibrary ?? {})).toEqual(['sub']);
  });

  it('round-trips a package and rejects invalid input', () => {
    const pkg = buildWorkflowPackage(task('a', workflow('main', '主流程')), []);
    const parsed = parseWorkflowPackage(JSON.stringify(pkg));
    expect(parsed.workflow.workflowId).toBe('main');

    expect(() => parseWorkflowPackage('{}')).toThrow('顶班同事');
    expect(() =>
      parseWorkflowPackage(
        JSON.stringify({
          format: WORKFLOW_PACKAGE_FORMAT,
          version: 1,
          workflow: { workflowId: 'broken' },
        }),
      ),
    ).toThrow('校验失败');
  });

  it('migrates legacy node aliases while importing a package', () => {
    const legacy = workflow('legacy', '旧流程');
    legacy.nodes = [{ id: 'n1', type: 'ocr.qrDecode', params: { path: 'C:/tmp/qr.png' } }];
    const parsed = parseWorkflowPackage(
      JSON.stringify({
        format: WORKFLOW_PACKAGE_FORMAT,
        version: 1,
        exportedAt: '2026-12-10T00:00:00.000Z',
        name: '旧流程',
        workflow: legacy,
      }),
    );
    expect(parsed.workflow.nodes[0]?.type).toBe('data.qr.decode');
  });

  it('rejects packages with retired nodes that need manual replacement', () => {
    const legacy = workflow('legacy', '旧流程');
    legacy.nodes = [{ id: 'n1', type: 'data.pdf.extract', params: { path: 'C:/tmp/a.pdf' } }];
    expect(() =>
      parseWorkflowPackage(
        JSON.stringify({
          format: WORKFLOW_PACKAGE_FORMAT,
          version: 1,
          workflow: legacy,
        }),
      ),
    ).toThrow('专业软件');
  });

  it('creates a safe file name', () => {
    expect(packageFileName('财务/对账:2026')).toBe('财务-对账-2026.dingbantongshi.json');
    expect(packageFileName('')).toBe('dingbantongshi-flow.dingbantongshi.json');
  });
});
