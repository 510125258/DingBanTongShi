import { describe, expect, it } from 'vitest';

import {
  applyParameterHints,
  buildRecordedWorkflow,
  describeRecordedStep,
  inferParameters,
  type RecordedEvent,
} from '../src/index';

const events: RecordedEvent[] = [
  { kind: 'browser.navigate', url: 'https://example.com/orders' },
  { kind: 'browser.type', target: '订单号', value: 'INV-2026-0001' },
  { kind: 'browser.type', target: '日期', value: '2026-12-07' },
  { kind: 'browser.click', target: '查询' },
  { kind: 'browser.click', target: '导出' },
];

describe('recorder core', () => {
  it('turns events into readable business steps', () => {
    for (const event of events) {
      expect(describeRecordedStep(event)).not.toMatch(/selector|xpath|css|变量/i);
    }
    expect(describeRecordedStep(events[1]!)).toBe('在「订单号」填写「INV-2026-0001」');
    expect(
      describeRecordedStep({
        kind: 'browser.type',
        target: '#name',
        value: '张三',
        label: '姓名',
      }),
    ).toBe('在「姓名」填写「张三」');
  });

  it('infers dates, order numbers, URLs and file paths', () => {
    const hints = inferParameters([
      ...events,
      { kind: 'browser.type', target: '文件', value: 'C:\\DingBanTongShi\\orders.xlsx' },
    ]);
    const labels = hints.map((hint) => hint.label);

    expect(labels).toContain('网址');
    expect(labels).toContain('订单号/编号');
    expect(labels).toContain('日期');
    expect(labels).toContain('文件位置');
  });

  it('replaces inferred values with variables', () => {
    const hints = inferParameters(events);
    const parameterized = applyParameterHints(events, hints);
    const serialized = JSON.stringify(parameterized);

    expect(serialized).toContain('{{url1}}');
    expect(serialized).toContain('{{orderNo1}}');
    expect(serialized).toContain('{{date1}}');
  });

  it('builds a valid sequential workflow with parameter variables', () => {
    const { workflow, hints } = buildRecordedWorkflow(events, {
      workflowId: 'recorded-orders',
      name: '每日订单查询',
      parameterAnswers: { '0-url-url1': 'https://bank.example.com' },
    });

    expect(workflow.nodes).toHaveLength(5);
    expect(workflow.edges).toHaveLength(4);
    expect(workflow.nodes[0]?.type).toBe('browser.open');
    expect(workflow.variables?.url1?.value).toBe('https://bank.example.com');
    expect(workflow.variables?.orderNo1?.value).toBe('INV-2026-0001');
    expect(hints.length).toBeGreaterThanOrEqual(3);
  });

  it('records mobile taps and swipes with the shared builder', () => {
    const { workflow } = buildRecordedWorkflow(
      [
        { kind: 'mobile.tap', target: 'text=登录' },
        { kind: 'mobile.swipe', fromX: 10, fromY: 20, toX: 30, toY: 40 },
      ],
      { workflowId: 'recorded-mobile' },
    );

    expect(workflow.nodes.map((node) => node.type)).toEqual(['mobile.tap', 'mobile.swipe']);
    expect(workflow.nodes[1]?.params).toMatchObject({ fromX: 10, toX: 30, toY: 40 });
  });

  it('records right-click, shortcuts and desktop toggles', () => {
    const { workflow } = buildRecordedWorkflow(
      [
        { kind: 'browser.rightClick', target: '#menu', label: '菜单' },
        { kind: 'browser.pressKey', key: 'Control+S' },
        {
          kind: 'desktop.toggle',
          target: 'auto_id=agree',
          window: '设置',
          checked: true,
          label: '同意',
        },
      ],
      { workflowId: 'recorded-extra' },
    );

    expect(workflow.nodes.map((node) => node.type)).toEqual([
      'browser.rightClick',
      'browser.pressKey',
      'desktop.toggle',
    ]);
    expect(workflow.nodes[1]?.params?.key).toBe('Control+S');
    expect(workflow.nodes[2]?.params?.checked).toBe(true);
    expect(describeRecordedStep({ kind: 'browser.pressKey', key: 'Control+S' })).toBe(
      '按下「Control+S」',
    );
  });

  it('records desktop window steps after browser actions', () => {
    const { workflow } = buildRecordedWorkflow(
      [
        { kind: 'browser.navigate', url: 'https://example.com' },
        { kind: 'browser.click', target: '订单列表' },
        { kind: 'desktop.window', title: '订单系统' },
      ],
      { workflowId: 'recorded-window' },
    );

    expect(workflow.nodes.map((node) => node.type)).toEqual([
      'browser.open',
      'browser.click',
      'desktop.window',
    ]);
  });
});

describe('mobile pinch recording', () => {
  it('maps a pinch event to the mobile pinch node', () => {
    const { workflow } = buildRecordedWorkflow(
      [{ kind: 'mobile.pinch', x: 540, y: 1200, scale: 1.8, durationMs: 350 }],
      { workflowId: 'recorded-pinch' },
    );
    expect(workflow.nodes[0]?.type).toBe('mobile.pinch');
    expect(workflow.nodes[0]?.params).toMatchObject({
      x: 540,
      y: 1200,
      scale: 1.8,
      durationMs: 350,
    });
  });
});
