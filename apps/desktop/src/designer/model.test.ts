import { describe, expect, it } from 'vitest';
import { BUSINESS_ACTIONS, defaultAnswers } from '@dingbantongshi/business-actions';
import type { Workflow } from '@dingbantongshi/workflow-schema';

import {
  addComment,
  addDraftEdge,
  addStep,
  autoLayoutPositions,
  copyStepsPayload,
  createAnnotation,
  createDraft,
  createGroup,
  designerStepIdForNode,
  diffDrafts,
  draftVariableOptions,
  edgeAtPosition,
  insertStepIntoEdge,
  directBodySteps,
  draftMarkdown,
  directTrySteps,
  draftFromImportedWorkflow,
  draftFromRecordedWorkflow,
  duplicateStep,
  highRiskSteps,
  mergeCloudDraft,
  moveStep,
  pasteSteps,
  reconnectDraftEdge,
  removeAnnotation,
  removeComment,
  removeGroup,
  removeStep,
  setDraftFolder,
  setDraftTags,
  renameDraft,
  setDraftLock,
  toggleCommentResolved,
  stepIoPreview,
  toWorkflow,
  toWorkflowUntil,
  updateAnnotation,
  updateAnswer,
  updateGroup,
  updateStep,
  validateDraft,
} from './model';

describe('designer model', () => {
  it('converts a linear package workflow into an editable draft', () => {
    const workflow: Workflow = {
      schemaVersion: '0.1',
      workflowId: 'imported-flow',
      name: '导入流程',
      variables: {
        orderNo: { type: 'string', value: 'DEFAULT', description: '订单号', input: true },
      },
      startNodeId: 'n1',
      nodes: [
        { id: 'n1', type: 'browser.open', params: { url: 'https://example.com' } },
        { id: 'n2', type: 'browser.click', params: { target: '登录' } },
      ],
      edges: [{ from: 'n1', to: 'n2' }],
    };

    const converted = draftFromImportedWorkflow(workflow, '导入草稿');

    expect(converted.draft.name).toBe('导入草稿');
    expect(converted.draft.steps.map((step) => step.actionId)).toEqual([
      'browser-open',
      'browser-click',
    ]);
    expect(converted.draft.variables?.orderNo).toMatchObject({
      value: 'DEFAULT',
      input: true,
    });
    expect(converted.warnings).toEqual([]);
  });

  it('warns when an imported workflow contains containers', () => {
    const workflow: Workflow = {
      schemaVersion: '0.1',
      workflowId: 'branching',
      name: '分支流程',
      startNodeId: 'n1',
      nodes: [
        { id: 'n1', type: 'logic.if', params: { condition: 'true' }, body: ['n2'] },
        { id: 'n2', type: 'browser.open', params: { url: 'https://example.com' } },
      ],
      edges: [{ from: 'n1', to: 'n2' }],
    };

    const converted = draftFromImportedWorkflow(workflow);

    expect(converted.warnings.join(' ')).toContain('分支');
  });

  it('handles drafts with more than 100 steps', () => {
    let draft = createDraft('大规模流程');
    for (let index = 0; index < 120; index += 1) {
      draft = addStep(draft, 'logic-set-variable', {
        name: `value${index}`,
        value: String(index),
      });
    }

    const positions = autoLayoutPositions(draft);

    expect(draft.steps).toHaveLength(120);
    expect(Object.keys(positions)).toHaveLength(120);
    expect(validateDraft(draft).valid).toBe(true);
  });

  it('adds, resolves, removes comments and locks drafts', () => {
    let draft = createDraft('协作');
    draft = addComment(draft, '这里需要确认', { stepId: 'step-1' }, '张三');
    const commentId = draft.comments?.[0]?.id;
    expect(draft.comments?.[0]).toMatchObject({
      author: '张三',
      text: '这里需要确认',
      stepId: 'step-1',
      resolved: false,
    });

    draft = toggleCommentResolved(draft, commentId!);
    expect(draft.comments?.[0]?.resolved).toBe(true);
    draft = removeComment(draft, commentId!);
    expect(draft.comments).toHaveLength(0);

    draft = setDraftLock(draft, '张三');
    expect(draft.lock?.owner).toBe('张三');
    draft = setDraftLock(draft, null);
    expect(draft.lock).toBeUndefined();
  });

  it('merges cloud comments, variables and the newest lock before upload', () => {
    const local = addComment(createDraft('本机流程'), '本机评论', undefined, '张三');
    const remoteBase = addComment(createDraft('云端流程'), '云端评论', undefined, '李四');
    const remote = {
      ...remoteBase,
      variables: {
        total: { type: 'number' as const, value: '1' },
        shared: { type: 'string' as const, value: 'remote' },
      },
      lock: { owner: '李四', lockedAt: '2026-12-08T08:00:00.000Z' },
      updatedAt: '2026-12-08T08:00:00.000Z',
    };
    const localWithVariables = {
      ...local,
      variables: { shared: { type: 'string' as const, value: 'local' } },
      lock: { owner: '张三', lockedAt: '2026-12-08T09:00:00.000Z' },
    };

    const merged = mergeCloudDraft(localWithVariables, remote);

    expect(merged.name).toBe('本机流程');
    expect(merged.comments?.map((comment) => comment.text).sort()).toEqual([
      '云端评论',
      '本机评论',
    ]);
    expect(merged.variables?.shared?.value).toBe('local');
    expect(merged.variables?.total?.value).toBe('1');
    expect(merged.lock?.owner).toBe('张三');
  });

  it('maps serialized workflow step ids back to canvas steps', () => {
    let draft = createDraft('进度映射');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'browser-click', { target: '登录' });

    expect(designerStepIdForNode(draft.steps, 'step-1')).toBe(draft.steps[0]?.id);
    expect(designerStepIdForNode(draft.steps, 'step-2')).toBe(draft.steps[1]?.id);
    expect(designerStepIdForNode(draft.steps, draft.steps[0]!.id)).toBe(draft.steps[0]?.id);
    expect(designerStepIdForNode(draft.steps, 'step-99')).toBeUndefined();
    expect(designerStepIdForNode(draft.steps, 'unknown')).toBeUndefined();
  });

  it('finds an edge near a drop point and inserts a step into it', () => {
    let draft = createDraft('连线插入');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'browser-click', { target: '登录' });
    const [first, second] = draft.steps;
    draft = {
      ...draft,
      edges: [
        {
          id: 'edge-1',
          from: first!.id,
          to: second!.id,
          condition: '{{flag}} == true',
        },
      ],
    };

    expect(edgeAtPosition(draft, { x: 150, y: 349 }, 30)).toBe('edge-1');

    const inserted = insertStepIntoEdge(draft, 'logic-wait', 'edge-1', { x: 0, y: 90 });
    expect(inserted).toBeDefined();
    const newStep = inserted!.draft.steps.find((step) => step.id === inserted!.stepId)!;
    expect(newStep.actionId).toBe('logic-wait');
    const edges = inserted!.draft.edges ?? [];
    expect(edges.some((edge) => edge.id === 'edge-1')).toBe(false);
    expect(edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ from: first!.id, to: newStep.id }),
        expect.objectContaining({
          from: newStep.id,
          to: second!.id,
          condition: '{{flag}} == true',
        }),
      ]),
    );
  });

  it('copies and pastes selected steps with their internal edges', () => {
    let draft = createDraft('复制粘贴');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'browser-click', { target: '登录' });
    const [first, second] = draft.steps;
    draft = {
      ...draft,
      edges: [{ id: 'edge-copy', from: first!.id, to: second!.id }],
      positions: {
        [first!.id]: { x: 100, y: 100 },
        [second!.id]: { x: 100, y: 280 },
      },
    };

    const clipboard = copyStepsPayload(draft, [first!.id, second!.id]);
    expect(clipboard.steps).toHaveLength(2);
    expect(clipboard.edges).toHaveLength(1);

    const pasted = pasteSteps(draft, clipboard);
    expect(pasted.stepIds).toHaveLength(2);
    expect(pasted.draft.steps).toHaveLength(4);
    expect(pasted.draft.positions?.[pasted.stepIds[0]!]).toEqual({ x: 440, y: 100 });
    expect(
      pasted.draft.edges?.some(
        (edge) =>
          edge.from === pasted.stepIds[0] &&
          edge.to === pasted.stepIds[1] &&
          edge.id !== 'edge-copy',
      ),
    ).toBe(true);
  });

  it('rejects edges that form a cycle', () => {
    let draft = createDraft('环检测');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'browser-click', { target: '登录' });
    draft = addDraftEdge(draft, draft.steps[1]!.id, draft.steps[0]!.id);

    const validation = validateDraft(draft);
    expect(validation.valid).toBe(false);
    expect(validation.issues.some((issue) => issue.message.includes('连线形成了环'))).toBe(true);
  });

  it('marks variables that should be asked before a manual run', () => {
    const draft = createDraft('参数流程');
    draft.variables = {
      orderNo: { type: 'string', value: 'DEFAULT', description: '订单号', input: true },
    };

    const workflow = toWorkflow(draft);

    expect(workflow.variables?.orderNo).toMatchObject({
      type: 'string',
      value: 'DEFAULT',
      description: '订单号',
      input: true,
    });
  });

  it('chains table transforms into later table writes', () => {
    let draft = createDraft('表格链');
    draft = addStep(draft, 'excel-read', { path: 'orders.xlsx' });
    draft = addStep(draft, 'data-filter', {
      table: '{{excel_1}}',
      columnIndex: '1',
      compare: 'equals',
      value: '已支付',
    });
    draft = addStep(draft, 'excel-write', { path: 'paid.xlsx' });

    const workflow = toWorkflow(draft);

    expect(workflow.nodes[0]?.params?.output).toBe('excel_1');
    expect(workflow.variables?.excel_1).toMatchObject({ type: 'table' });
    expect(workflow.nodes[1]?.params?.output).toBe('tableResult_2');
    expect(workflow.variables?.tableResult_2).toMatchObject({ type: 'table' });
    expect(workflow.nodes[2]?.params?.values).toBe('{{tableResult_2}}');
    expect(stepIoPreview(draft, draft.steps[1]!).outputs).toEqual([
      { name: 'tableResult_2', type: 'table' },
    ]);
  });

  it('fills and respects explicit table sources on write steps', () => {
    let draft = createDraft('写入来源');
    draft = addStep(draft, 'excel-read', { path: 'in.xlsx' });
    draft = addStep(draft, 'data-sort', {
      table: '{{excel_1}}',
      columnIndex: '1',
      descending: 'desc',
    });
    draft = addStep(draft, 'excel-write', { path: 'out.xlsx' });

    expect(draft.steps[2]?.answers.table).toBe('{{tableResult_2}}');
    expect(toWorkflow(draft).nodes[2]?.params?.values).toBe('{{tableResult_2}}');

    const explicit = updateStep(draft, draft.steps[2]!.id, {
      answers: { ...draft.steps[2]!.answers, table: '{{excel_1}}' },
    });
    expect(toWorkflow(explicit).nodes[2]?.params?.values).toBe('{{excel_1}}');
  });

  it('registers outputs that cards only set inside buildParams', () => {
    let draft = createDraft('输出推断');
    draft = addStep(draft, 'integration-ssh', {
      connection: 'ssh://demo-host',
      command: 'ls',
    });
    draft = addStep(draft, 'file-search', { path: 'C:/temp', pattern: '*.txt' });

    expect(stepIoPreview(draft, draft.steps[0]!).outputs).toEqual([
      { name: 'sshResult_1', type: 'string' },
    ]);
    expect(stepIoPreview(draft, draft.steps[1]!).outputs).toEqual([
      { name: 'fileMatches_2', type: 'table' },
    ]);

    const workflow = toWorkflow(draft);
    expect(workflow.nodes[0]?.params?.output).toBe('sshResult_1');
    expect(workflow.nodes[1]?.params?.output).toBe('fileMatches_2');
    expect(workflow.variables?.sshResult_1).toMatchObject({ type: 'string' });
    expect(workflow.variables?.fileMatches_2).toMatchObject({ type: 'table' });
  });

  it('exposes every action output through the common output helper', () => {
    for (const action of BUSINESS_ACTIONS) {
      const params = action.buildParams(defaultAnswers(action));
      const hasOutput =
        Boolean(action.output) ||
        (typeof params.output === 'string' && params.output.trim() !== '');
      if (!hasOutput) continue;
      const draft = addStep(createDraft(action.id), action.id);
      const outputs = stepIoPreview(draft, draft.steps[0]!).outputs;
      const own = outputs.find((output) => output.name.endsWith('_1'));
      expect(own, action.id).toBeDefined();
      expect(own?.name, action.id).toMatch(/_1$/);
      expect(toWorkflow(draft).variables?.[own!.name], action.id).toBeDefined();
    }
  });

  it('exposes subflow and set-variable outputs', () => {
    let draft = createDraft('逻辑输出');
    draft = addStep(draft, 'logic-set-variable', { name: 'orderTotal', value: '100' });
    expect(stepIoPreview(draft, draft.steps[0]!).outputs).toContainEqual({
      name: 'orderTotal',
      type: 'string',
    });
    expect(toWorkflow(draft).variables?.orderTotal).toMatchObject({ type: 'string' });

    const subflow = addStep(createDraft('子流程输出'), 'subflow-run', {
      workflowId: 'order-import',
      io: 'result,total',
    });
    expect(stepIoPreview(subflow, subflow.steps[0]!).outputs).toEqual([
      { name: 'result', type: 'string' },
      { name: 'total', type: 'string' },
    ]);

    const loop = addStep(createDraft('循环输出'), 'logic-for-each', {
      items: '{{orders}}',
      itemVariable: 'row',
    });
    expect(stepIoPreview(loop, loop.steps[0]!).outputs).toEqual([
      { name: 'row', type: 'string' },
      { name: 'rowIndex', type: 'number' },
    ]);
  });

  it('collects upstream and runtime variables for pickers', () => {
    let draft = createDraft('变量选择');
    draft = addStep(draft, 'excel-read', { path: 'orders.xlsx' });
    draft = addStep(draft, 'data-filter', {
      table: '{{excel_1}}',
      columnIndex: '0',
      compare: 'equals',
      value: 'A-1',
    });
    draft = addStep(draft, 'excel-write', { path: 'out.xlsx' });
    draft = {
      ...draft,
      variables: { customer: { type: 'string', value: '', alias: '客户名称' } },
    };

    const options = draftVariableOptions(draft, draft.steps[2]!.id, {
      extra: [['A-1']],
      flag: true,
    });
    const names = options.map((option) => option.name);

    expect(names).toContain('excel_1');
    expect(names).toContain('tableResult_2');
    expect(names).not.toContain('tableResult_3');
    expect(options.find((option) => option.name === 'excel_1')).toMatchObject({
      type: 'table',
      source: 'step',
    });
    expect(options.find((option) => option.name === 'extra')?.type).toBe('table');
    expect(options.find((option) => option.name === 'flag')?.type).toBe('boolean');
    expect(options.find((option) => option.name === 'customer')?.alias).toBe('客户名称');
  });

  it('sets and clears draft folders', () => {
    const draft = createDraft('文件夹流程');
    const filed = setDraftFolder(draft, '电商');
    expect(filed.folder).toBe('电商');
    expect(setDraftFolder(filed, '').folder).toBeUndefined();
  });

  it('sets draft tags without touching steps', () => {
    const draft = createDraft('标签流程');
    const tagged = setDraftTags(draft, ['财务', '月度']);

    expect(tagged.tags).toEqual(['财务', '月度']);
    expect(tagged.steps).toEqual(draft.steps);
    expect(setDraftTags(tagged, []).tags).toBeUndefined();
  });

  it('serializes disabled steps as runIf false', () => {
    let draft = createDraft('禁用步骤');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'browser-click', { target: '登录' });
    draft = updateStep(draft, draft.steps[1]!.id, { disabled: true });

    const workflow = toWorkflow(draft);
    expect(workflow.nodes[1]?.runIf).toBe('false');

    const enabled = updateStep(draft, draft.steps[1]!.id, { disabled: false });
    expect(toWorkflow(enabled).nodes[1]?.runIf).toBeUndefined();
  });

  it('warns about steps that are not connected to the flow', () => {
    let draft = createDraft('孤立节点');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'browser-click', { target: '登录' });
    draft = addStep(draft, 'browser-wait', { target: '完成', timeoutMs: '15' });
    draft = {
      ...draft,
      edges: [{ id: 'only-edge', from: draft.steps[0]!.id, to: draft.steps[1]!.id }],
    };

    const validation = validateDraft(draft);
    expect(validation.valid).toBe(false);
    expect(validation.issues.some((issue) => issue.message.includes('没有连接到流程'))).toBe(true);
  });

  it('reconnects an edge to another node and preserves its condition', () => {
    let draft = createDraft('连线改接');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'browser-click', { target: '登录' });
    draft = addStep(draft, 'browser-wait', { target: '完成', timeoutMs: '15' });
    draft = {
      ...draft,
      edges: [
        {
          id: 'edge-reconnect',
          from: draft.steps[0]!.id,
          to: draft.steps[1]!.id,
          condition: '{{flag}} == true',
        },
      ],
    };

    const moved = reconnectDraftEdge(
      draft,
      'edge-reconnect',
      draft.steps[0]!.id,
      draft.steps[2]!.id,
    );
    expect(moved.edges?.[0]).toMatchObject({
      from: draft.steps[0]?.id,
      to: draft.steps[2]?.id,
      condition: '{{flag}} == true',
    });

    const changed = reconnectDraftEdge(
      moved,
      'edge-reconnect',
      draft.steps[0]!.id,
      draft.steps[2]!.id,
      '{{other}} == false',
    );
    expect(changed.edges?.[0]?.condition).toBe('{{other}} == false');
  });

  it('exports a readable Markdown flow description', () => {
    let draft = createDraft('订单处理');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'browser-click', { target: '#submit' });

    const markdown = draftMarkdown(draft);

    expect(markdown).toContain('# 订单处理');
    expect(markdown).toContain('1. **打开网页**');
    expect(markdown).toContain('2. **点击页面内容**');
  });

  it('diffs added, removed and changed steps', () => {
    let base = createDraft('差异');
    base = addStep(base, 'browser-open', { url: 'https://example.com' });
    const removedId = base.steps[0]!.id;
    let next = addStep(base, 'browser-click', { target: '#go' });
    next = updateStep(next, removedId, { title: '改过的标题' });

    const diff = diffDrafts(base, next);
    expect(diff.added.map((step) => step.actionId)).toEqual(['browser-click']);
    expect(diff.changed).toHaveLength(1);
    expect(diff.changed[0]?.after.title).toBe('改过的标题');
    expect(diff.removed).toHaveLength(0);
    expect(diff.orderChanged).toBe(false);

    const removed = removeStep(next, removedId);
    expect(diffDrafts(next, removed).removed).toHaveLength(1);
  });

  it('builds a valid sequential workflow', () => {
    let draft = createDraft('每日订单');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com/orders' });
    draft = addStep(draft, 'browser-read-table', { target: '订单列表' });
    draft = addStep(draft, 'excel-write', {
      path: 'C:\\DingBanTongShi\\订单.xlsx',
      sheet: 'Orders',
    });

    const validation = validateDraft(draft);

    expect(validation.valid).toBe(true);
    expect(validation.workflow.nodes).toHaveLength(3);
    expect(validation.workflow.edges).toEqual([
      { from: 'step-1', to: 'step-2' },
      { from: 'step-2', to: 'step-3' },
    ]);
    expect(validation.workflow.variables?.table_2?.type).toBe('table');
    expect(validation.workflow.nodes[2]?.params?.values).toBe('{{table_2}}');
  });

  it('does not rebuild deleted edges as a legacy chain', () => {
    let draft = createDraft('删除连线');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'browser-click', { target: '登录' });
    draft = { ...draft, edges: [] };

    expect(toWorkflow(draft).edges).toEqual([]);
    expect(validateDraft(draft).valid).toBe(false);
  });

  it('serializes conditional graph edges and a start node', () => {
    let draft = createDraft('条件流程');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'logic-if', { condition: '{{count}} > 0' });
    draft = addStep(draft, 'browser-click', { target: '有数据' });
    draft = addStep(draft, 'browser-click', { target: '无数据' });
    const [start, condition, yes, no] = draft.steps;
    draft = { ...draft, edges: [] };
    draft = addDraftEdge(draft, start!.id, condition!.id);
    draft = addDraftEdge(draft, condition!.id, yes!.id, '{{__lastCondition}} == true');
    draft = addDraftEdge(draft, condition!.id, no!.id, '{{__lastCondition}} == false');

    const workflow = toWorkflow(draft);

    expect(workflow.startNodeId).toBe('step-1');
    expect(workflow.edges).toEqual([
      { from: 'step-1', to: 'step-2' },
      { from: 'step-2', to: 'step-3', condition: '{{__lastCondition}} == true' },
      { from: 'step-2', to: 'step-4', condition: '{{__lastCondition}} == false' },
    ]);
  });

  it('imports a recorded workflow as editable business steps', () => {
    const workflow: Workflow = {
      schemaVersion: '0.1',
      workflowId: 'recorded-test',
      name: '录制的订单查询',
      variables: {
        orderNo1: { type: 'string', value: 'SO-2026-001' },
      },
      nodes: [
        {
          id: 'step-1',
          type: 'browser.open',
          title: '打开订单页',
          params: { url: 'https://example.com/orders' },
        },
        {
          id: 'step-2',
          type: 'browser.type',
          title: '填写订单号',
          params: { target: '订单号', value: '{{orderNo1}}' },
        },
      ],
      edges: [{ from: 'step-1', to: 'step-2' }],
    };

    const draft = draftFromRecordedWorkflow(workflow);

    expect(draft.name).toBe('录制的订单查询');
    expect(draft.steps.map((step) => step.actionId)).toEqual(['browser-open', 'browser-type']);
    expect(draft.steps[1]?.answers.value).toBe('SO-2026-001');
    expect(validateDraft(draft).valid).toBe(true);
  });

  it('reports missing required answers', () => {
    let draft = createDraft();
    draft = addStep(draft, 'browser-open');
    draft = addStep(draft, 'browser-wait');

    const validation = validateDraft(draft);

    expect(validation.valid).toBe(false);
    expect(validation.issues.some((issue) => issue.path.includes('/url'))).toBe(true);
    expect(
      validation.issues.some(
        (issue) => issue.path.startsWith('/nodes/1') && issue.message.includes('等待哪段文字出现'),
      ),
    ).toBe(true);
  });

  it('moves, duplicates, collapses and removes steps', () => {
    let draft = createDraft();
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'browser-click', { target: '查询' });
    draft = addStep(draft, 'browser-wait', { target: '结果' });

    draft = moveStep(draft, draft.steps[2]!.id, -2);
    expect(draft.steps[0]?.actionId).toBe('browser-wait');

    draft = duplicateStep(draft, draft.steps[0]!.id);
    expect(draft.steps).toHaveLength(4);

    const targetId = draft.steps[1]!.id;
    draft = updateStep(draft, targetId, { collapsed: true, title: '等一下' });
    expect(draft.steps[1]?.collapsed).toBe(true);
    expect(draft.steps[1]?.title).toBe('等一下');

    draft = removeStep(draft, targetId);
    expect(draft.steps).toHaveLength(3);
  });

  it('renames drafts and updates answers immutably', () => {
    let draft = createDraft('旧名字');
    draft = addStep(draft, 'browser-type', { target: '用户名', value: 'demo' });
    const stepId = draft.steps[0]!.id;

    const renamed = renameDraft(draft, '新名字');
    const answered = updateAnswer(renamed, stepId, 'value', 'dingbantongshi');

    expect(draft.name).toBe('旧名字');
    expect(renamed.name).toBe('新名字');
    expect(answered.steps[0]?.answers.value).toBe('dingbantongshi');
    expect(renamed.steps[0]?.answers.value).toBe('demo');
  });

  it('identifies high risk steps for confirmation', () => {
    let draft = createDraft();
    draft = addStep(draft, 'file-copy', { from: 'a.xlsx', to: 'b.xlsx' });
    draft = addStep(draft, 'file-archive', { path: 'a.xlsx', archiveDir: 'archive' });

    expect(highRiskSteps(draft).map((step) => step.actionId)).toEqual(['file-archive']);
  });

  it('builds a forEach container with a body and a continuation', () => {
    let draft = createDraft('逐行导出');
    draft = addStep(draft, 'excel-read', { path: 'C:\\DingBanTongShi\\订单.xlsx' });
    draft = addStep(draft, 'logic-for-each', {
      items: '{{excel_1}}',
      itemVariable: 'row',
    });
    const loop = draft.steps[1]!;
    draft = addStep(
      draft,
      'browser-type',
      { target: '订单号', value: '{{row_1}}' },
      { loopId: loop.id },
    );
    draft = addStep(draft, 'browser-click', { target: '保存' }, { loopId: loop.id });
    draft = addStep(draft, 'browser-click', { target: '下一件' });

    const workflow = toWorkflow(draft);
    const loopNode = workflow.nodes[1]!;

    expect(directBodySteps(draft, loop.id)).toHaveLength(2);
    expect(loopNode.body).toEqual(['step-3', 'step-4']);
    expect(workflow.edges).toContainEqual({ from: 'step-2', to: 'step-3' });
    expect(workflow.edges).toContainEqual({ from: 'step-2', to: 'step-5' });
    expect(validateDraft(draft).valid).toBe(true);
  });

  it('rejects a loop without a body', () => {
    let draft = createDraft('空循环');
    draft = addStep(draft, 'excel-read', { path: 'C:\\DingBanTongShi\\订单.xlsx' });
    draft = addStep(draft, 'logic-for-each', {
      items: '{{excel_1}}',
      itemVariable: 'row',
    });

    const validation = validateDraft(draft);

    expect(validation.valid).toBe(false);
    expect(validation.issues.some((issue) => issue.message.includes('循环体'))).toBe(true);
  });

  it('deletes a loop together with its body', () => {
    let draft = createDraft('删除循环');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'logic-for-each', { items: '{{rows}}', itemVariable: 'row' });
    const loop = draft.steps[1]!;
    draft = addStep(draft, 'browser-click', { target: '行内按钮' }, { loopId: loop.id });
    draft = addStep(draft, 'browser-click', { target: '结束' });

    draft = removeStep(draft, loop.id);

    expect(draft.steps.map((step) => step.answers.target ?? step.answers.url)).toEqual([
      'https://example.com',
      '结束',
    ]);
    expect(draft.edges).toContainEqual(
      expect.objectContaining({ from: draft.steps[0]!.id, to: draft.steps[1]!.id }),
    );
  });

  it('duplicates a loop and its body as a new container', () => {
    let draft = createDraft('复制循环');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'logic-for-each', { items: '{{rows}}', itemVariable: 'row' });
    const loop = draft.steps[1]!;
    draft = addStep(
      draft,
      'browser-type',
      { target: '名称', value: '{{row_1}}' },
      { loopId: loop.id },
    );
    const body = draft.steps[2]!;

    draft = duplicateStep(draft, loop.id);
    const copy = draft.steps.find((step) => step.title.endsWith('副本'))!;
    const copiedBody = directBodySteps(draft, copy.id);

    expect(copiedBody).toHaveLength(1);
    expect(copiedBody[0]?.id).not.toBe(body.id);
    expect(copiedBody[0]?.loopId).toBe(copy.id);
    expect(directBodySteps(draft, loop.id)).toHaveLength(1);
  });

  it('includes the loop when running to a step inside its body', () => {
    let draft = createDraft('运行到循环体');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'logic-for-each', { items: '{{rows}}', itemVariable: 'row' });
    const loop = draft.steps[1]!;
    draft = addStep(
      draft,
      'browser-type',
      { target: '名称', value: '{{row_1}}' },
      { loopId: loop.id },
    );
    draft = addStep(draft, 'browser-click', { target: '保存' }, { loopId: loop.id });
    const target = draft.steps[2]!;

    const workflow = toWorkflowUntil(draft, target.id);

    expect(workflow.nodes.map((node) => node.id)).toEqual(['step-1', 'step-2', 'step-3', 'step-4']);
    expect(workflow.nodes[1]?.body).toEqual(['step-3', 'step-4']);
  });

  it('lays out loop bodies under their container in the same column', () => {
    let draft = createDraft('自动整理');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'logic-for-each', { items: '{{rows}}', itemVariable: 'row' });
    const loop = draft.steps[1]!;
    draft = addStep(
      draft,
      'browser-type',
      { target: '名称', value: '{{row_1}}' },
      { loopId: loop.id },
    );
    draft = addStep(draft, 'browser-click', { target: '结束' });

    const positions = autoLayoutPositions(draft);

    expect(positions[loop.id]!.x).toBe(0);
    expect(positions[draft.steps[2]!.id]!.x).toBe(positions[loop.id]!.x);
    expect(positions[draft.steps[2]!.id]!.y).toBeGreaterThan(positions[loop.id]!.y);
    expect(positions[draft.steps[3]!.id]!.y).toBeGreaterThan(positions[draft.steps[2]!.id]!.y);
  });

  it('builds try, catch and finally regions from canvas containers', () => {
    let draft = createDraft('异常处理');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'logic-try');
    const tryStep = draft.steps[1]!;
    draft = addStep(
      draft,
      'browser-click',
      { target: '提交' },
      { tryTarget: { tryId: tryStep.id, region: 'try' } },
    );
    draft = addStep(
      draft,
      'browser-click',
      { target: '重试提交' },
      { tryTarget: { tryId: tryStep.id, region: 'catch' } },
    );
    draft = addStep(
      draft,
      'browser-click',
      { target: '关闭提示' },
      { tryTarget: { tryId: tryStep.id, region: 'finally' } },
    );
    draft = addStep(draft, 'browser-click', { target: '结束' });

    const node = toWorkflow(draft).nodes[1]!;

    expect(node.body).toEqual(['step-3']);
    expect(node.catchBody).toEqual(['step-4']);
    expect(node.finallyBody).toEqual(['step-5']);
    expect(validateDraft(draft).valid).toBe(true);
  });

  it('removes try, catch and finally steps with the container', () => {
    let draft = createDraft('删除异常处理');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'logic-try');
    const tryStep = draft.steps[1]!;
    draft = addStep(
      draft,
      'browser-click',
      { target: '尝试' },
      { tryTarget: { tryId: tryStep.id, region: 'try' } },
    );
    draft = addStep(
      draft,
      'browser-click',
      { target: '捕获' },
      { tryTarget: { tryId: tryStep.id, region: 'catch' } },
    );
    draft = addStep(draft, 'browser-click', { target: '结束' });

    draft = removeStep(draft, tryStep.id);

    expect(draft.steps.map((step) => step.answers.target ?? step.answers.url)).toEqual([
      'https://example.com',
      '结束',
    ]);
  });

  it('duplicates all try regions with the container', () => {
    let draft = createDraft('复制异常处理');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'logic-try');
    const tryStep = draft.steps[1]!;
    draft = addStep(
      draft,
      'browser-click',
      { target: '尝试' },
      { tryTarget: { tryId: tryStep.id, region: 'try' } },
    );
    draft = addStep(
      draft,
      'browser-click',
      { target: '捕获' },
      { tryTarget: { tryId: tryStep.id, region: 'catch' } },
    );
    draft = addStep(
      draft,
      'browser-click',
      { target: '收尾' },
      { tryTarget: { tryId: tryStep.id, region: 'finally' } },
    );

    draft = duplicateStep(draft, tryStep.id);
    const copy = draft.steps.find((step) => step.title.endsWith('副本'))!;

    expect(directTrySteps(draft, copy.id, 'try')).toHaveLength(1);
    expect(directTrySteps(draft, copy.id, 'catch')).toHaveLength(1);
    expect(directTrySteps(draft, copy.id, 'finally')).toHaveLength(1);
  });

  it('includes all try regions when running to a catch step', () => {
    let draft = createDraft('运行到捕获');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'logic-try');
    const tryStep = draft.steps[1]!;
    draft = addStep(
      draft,
      'browser-click',
      { target: '尝试' },
      { tryTarget: { tryId: tryStep.id, region: 'try' } },
    );
    draft = addStep(
      draft,
      'browser-click',
      { target: '捕获' },
      { tryTarget: { tryId: tryStep.id, region: 'catch' } },
    );
    draft = addStep(
      draft,
      'browser-click',
      { target: '收尾' },
      { tryTarget: { tryId: tryStep.id, region: 'finally' } },
    );
    const catchStep = draft.steps[3]!;

    const workflow = toWorkflowUntil(draft, catchStep.id);

    expect(workflow.nodes.map((node) => node.id)).toEqual([
      'step-1',
      'step-2',
      'step-3',
      'step-4',
      'step-5',
    ]);
    expect(workflow.nodes[1]?.body).toEqual(['step-3']);
    expect(workflow.nodes[1]?.catchBody).toEqual(['step-4']);
    expect(workflow.nodes[1]?.finallyBody).toEqual(['step-5']);
  });

  it('reports a try container without a try body', () => {
    let draft = createDraft('空异常处理');
    draft = addStep(draft, 'logic-try');
    const tryStep = draft.steps[0]!;
    draft = addStep(
      draft,
      'browser-click',
      { target: '捕获' },
      { tryTarget: { tryId: tryStep.id, region: 'catch' } },
    );

    const validation = validateDraft(draft);

    expect(validation.valid).toBe(false);
    expect(validation.issues.some((issue) => issue.message.includes('尝试区'))).toBe(true);
  });

  it('serializes retry, timeout and onError from advanced settings', () => {
    let draft = createDraft('高级设置');
    draft = addStep(draft, 'browser-click', { target: '提交' });
    const stepId = draft.steps[0]!.id;
    draft = updateStep(draft, stepId, {
      retry: 2,
      timeoutMs: 15000,
      onError: 'continue',
    });

    const node = toWorkflow(draft).nodes[0]!;

    expect(node.retry).toBe(2);
    expect(node.timeoutMs).toBe(15000);
    expect(node.onError).toBe('continue');
  });

  it('previews step inputs and generated output variables', () => {
    let draft = createDraft('输入输出');
    draft = addStep(draft, 'excel-read', { path: 'C:\\DingBanTongShi\\订单.xlsx' });
    draft = addStep(draft, 'browser-type', {
      target: '订单号',
      value: '{{excel_1}}',
    });
    const [read, type] = draft.steps;

    expect(stepIoPreview(draft, read!).outputs).toEqual([{ name: 'excel_1', type: 'table' }]);
    expect(stepIoPreview(draft, type!).inputs).toEqual(['excel_1']);
  });

  it('adds, updates and removes canvas annotations and groups', () => {
    let draft = createDraft('画布说明');
    const annotation = createAnnotation({ x: 10, y: 20 });
    const group = createGroup({ x: 100, y: 120 });
    draft = {
      ...draft,
      annotations: [annotation],
      groups: [group],
    };

    draft = updateAnnotation(draft, annotation.id, { text: '先打开网页', color: 'blue' });
    draft = updateGroup(draft, group.id, { title: '登录流程', width: 600 });
    expect(draft.annotations?.[0]?.text).toBe('先打开网页');
    expect(draft.groups?.[0]?.title).toBe('登录流程');
    expect(draft.groups?.[0]?.width).toBe(600);

    draft = removeAnnotation(draft, annotation.id);
    draft = removeGroup(draft, group.id);
    expect(draft.annotations).toEqual([]);
    expect(draft.groups).toEqual([]);
  });

  it('handles a 50-step canvas without changing order', () => {
    let draft = createDraft();
    for (let index = 0; index < 50; index += 1) {
      draft = addStep(draft, 'browser-wait', { target: `结果 ${index}`, timeoutMs: '5' });
    }

    const workflow = toWorkflow(draft);

    expect(workflow.nodes).toHaveLength(50);
    expect(workflow.nodes[49]?.id).toBe('step-50');
    expect(workflow.edges).toHaveLength(49);
  });

  it('validates JSON object and number answers before running', () => {
    let draft = createDraft('预检');
    draft = addStep(draft, 'plugin-action', {
      pluginId: 'acme.invoice',
      actionId: 'createInvoice',
      input: '{{first}} {{second}}',
    });
    expect(validateDraft(draft).issues.some((issue) => issue.path.endsWith('/input'))).toBe(true);
    draft = updateAnswer(draft, draft.steps[0]!.id, 'input', '{"id":"A-1"}');
    expect(validateDraft(draft).valid).toBe(true);

    let numberDraft = createDraft('预检数字');
    numberDraft = addStep(numberDraft, 'browser-switch-tab', {
      target: '订单',
      timeoutMs: 'abc',
    });
    expect(
      validateDraft(numberDraft).issues.some((issue) => issue.path.endsWith('/timeoutMs')),
    ).toBe(true);
    numberDraft = updateAnswer(numberDraft, numberDraft.steps[0]!.id, 'timeoutMs', '15');
    expect(validateDraft(numberDraft).valid).toBe(true);

    let enumDraft = createDraft('预检枚举');
    enumDraft = addStep(enumDraft, 'browser-route', { url: '**/api/*', action: 'bogus' });
    expect(validateDraft(enumDraft).issues.some((issue) => issue.path.endsWith('/action'))).toBe(
      true,
    );

    let catalogDraft = createDraft('预检目录');
    catalogDraft = addStep(catalogDraft, 'plugin-action', {
      pluginId: 'acme plugin',
      actionId: 'run',
      input: '',
    });
    expect(
      validateDraft(catalogDraft).issues.some((issue) => issue.path.endsWith('/pluginId')),
    ).toBe(true);

    const requiredDraft = addStep(createDraft('预检必填'), 'redis-command', {
      url: '',
      commandLine: '',
    });
    expect(
      validateDraft(requiredDraft).issues.some((issue) =>
        /must NOT have fewer|required property/i.test(issue.message),
      ),
    ).toBe(false);
  });
});
