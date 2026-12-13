import { describe, expect, it } from 'vitest';

import { generateSteps } from './generate';
import { appendGeneratedSteps, createDraft, toWorkflow } from './model';

describe('natural language flow generation', () => {
  it('turns a mixed Chinese description into ordered steps', () => {
    const result = generateSteps(
      '打开 https://example.com，点击登录，在用户名输入 demo，等待 2 秒，截图保存到 C:\\DingBanTongShi\\登录.png',
    );

    expect(result.warnings).toHaveLength(0);
    expect(result.steps.map((step) => step.actionId)).toEqual([
      'browser-open',
      'browser-click',
      'browser-type',
      'logic-wait',
      'browser-screenshot',
    ]);
    expect(result.steps[0]?.answers).toEqual({ url: 'https://example.com' });
    expect(result.steps[1]?.answers).toEqual({ target: '登录', button: 'left' });
    expect(result.steps[2]?.answers).toEqual({ target: '用户名', value: 'demo' });
    expect(result.steps[3]?.answers).toEqual({ seconds: '2' });
    expect(result.steps[4]?.answers.path).toBe('C:\\DingBanTongShi\\登录.png');
  });

  it('splits chained steps marked with 然后', () => {
    const result = generateSteps('打开 https://example.com 然后等待 3 秒');

    expect(result.steps.map((step) => step.actionId)).toEqual(['browser-open', 'logic-wait']);
  });

  it('recognizes Excel, HTTP, variables, confirmation and conditions', () => {
    const result = generateSteps(
      '读取 C:\\DingBanTongShi\\订单.xlsx，POST https://api.example.com/orders，设置变量 total 为 100，请确认金额无误，如果{{total}} > 50 就继续',
    );

    expect(result.steps.map((step) => step.actionId)).toEqual([
      'excel-read',
      'integration-http',
      'logic-set-variable',
      'human-confirm',
      'logic-if',
    ]);
    expect(result.steps[1]?.answers.request).toBe('POST https://api.example.com/orders');
    expect(result.steps[2]?.answers).toEqual({ name: 'total', value: '100' });
    expect(result.steps[4]?.answers.condition).toBe('{{total}} > 50');
  });

  it('puts generated steps into a loop body until 结束循环', () => {
    const result = generateSteps(
      '对{{orders}}逐行处理，在状态输入完成，保存到 C:\\DingBanTongShi\\结果.xlsx，结束循环，打开 https://example.com',
    );

    expect(result.warnings).toHaveLength(0);
    expect(result.steps.map((step) => step.actionId)).toEqual([
      'logic-for-each',
      'browser-type',
      'excel-write',
      'browser-open',
    ]);
    expect(result.steps.map((step) => step.group)).toEqual([undefined, 0, 0, undefined]);
  });

  it('generates if/else branches and wires their conditions', () => {
    const result = generateSteps(
      '如果{{total}} > 50 就人工确认金额，否则发送邮件给ops@example.com',
    );

    expect(result.steps.map((step) => step.actionId)).toEqual([
      'logic-if',
      'human-confirm',
      'integration-email',
    ]);
    expect(result.steps.map((step) => step.branchRegion)).toEqual([undefined, 'then', 'else']);

    const { draft } = appendGeneratedSteps(createDraft('branches'), result.steps);
    const workflow = toWorkflow(draft);
    const ifNode = workflow.nodes.find((node) => node.type === 'logic.if');
    const thenNode = workflow.nodes.find((node) => node.type === 'human.confirm');
    const elseNode = workflow.nodes.find((node) => node.type === 'integration.email');
    const edges = workflow.edges ?? [];
    expect(
      edges.find(
        (edge) =>
          edge.from === ifNode?.id &&
          edge.to === thenNode?.id &&
          edge.condition === '{{__lastCondition}} == true',
      ),
    ).toBeDefined();
    expect(
      edges.find(
        (edge) =>
          edge.from === ifNode?.id &&
          edge.to === elseNode?.id &&
          edge.condition === '{{__lastCondition}} == false',
      ),
    ).toBeDefined();
  });

  it('generates switch cases and wires each branch', () => {
    const result = generateSteps(
      '根据{{status}}：已完成执行保存到 C:\\DingBanTongShi\\完成.xlsx，待处理则发送邮件给ops@example.com',
    );

    expect(result.steps.map((step) => step.actionId)).toEqual([
      'logic-switch',
      'excel-write',
      'integration-email',
    ]);
    expect(result.steps.map((step) => step.switchCase)).toEqual([undefined, 0, 1]);
    expect(result.steps[0]?.answers).toEqual({
      expression: '{{status}}',
      cases: '已完成,待处理',
    });

    const { draft } = appendGeneratedSteps(createDraft('switch'), result.steps);
    const workflow = toWorkflow(draft);
    const switchNode = workflow.nodes.find((node) => node.type === 'logic.switch');
    const thenNode = workflow.nodes.find((node) => node.type === 'data.excel.write');
    const elseNode = workflow.nodes.find((node) => node.type === 'integration.email');
    const edges = workflow.edges ?? [];
    expect(
      edges.find(
        (edge) =>
          edge.from === switchNode?.id &&
          edge.to === thenNode?.id &&
          edge.condition === '{{__switchCase}} == 0',
      ),
    ).toBeDefined();
    expect(
      edges.find(
        (edge) =>
          edge.from === switchNode?.id &&
          edge.to === elseNode?.id &&
          edge.condition === '{{__switchCase}} == 1',
      ),
    ).toBeDefined();
  });

  it('generates try/catch failure branches', () => {
    const result = generateSteps(
      '开始尝试点击提交，如果失败就人工确认原因，结束尝试，打开 https://example.com',
    );

    expect(result.steps.map((step) => step.actionId)).toEqual([
      'logic-try',
      'browser-click',
      'human-confirm',
      'browser-open',
    ]);
    expect(result.steps[1]?.tryRegion).toBe('try');
    expect(result.steps[2]?.tryRegion).toBe('catch');
    expect(result.steps[2]?.tryGroup).toBe(0);

    const { draft } = appendGeneratedSteps(createDraft('failure'), result.steps);
    expect(draft.steps[1]?.tryId).toBe(draft.steps[0]?.id);
    expect(draft.steps[2]?.tryId).toBe(draft.steps[0]?.id);
    expect(draft.steps[2]?.tryRegion).toBe('catch');
  });

  it('reports sentences it cannot map instead of dropping them', () => {
    const result = generateSteps('随便做点事情，打开 https://example.com');

    expect(result.steps).toHaveLength(1);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('随便做点事情');
  });

  it('asks for a description when the input is empty', () => {
    expect(generateSteps('   ').warnings).toHaveLength(1);
  });
});
