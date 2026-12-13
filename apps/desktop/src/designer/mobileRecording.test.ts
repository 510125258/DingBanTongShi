import { describe, expect, it } from 'vitest';
import { validateWorkflow } from '@dingbantongshi/workflow-schema';

import {
  buildMobileRecordedWorkflow,
  describeMobileStep,
  mobileStepsToEvents,
  type MobileRecordedStep,
} from './mobileRecording';

const steps: MobileRecordedStep[] = [
  { type: 'mobile.tap', params: { target: 'text=登录 || id=login' } },
  { type: 'mobile.tapAt', params: { x: 100, y: 200 } },
  { type: 'mobile.longPress', params: { target: 'class=item', durationMs: 900 } },
  { type: 'mobile.doubleTapAt', params: { x: 50, y: 60 } },
  {
    type: 'mobile.swipe',
    params: { fromX: 10, fromY: 20, toX: 30, toY: 40, durationMs: 350 },
  },
  { type: 'mobile.input', params: { text: '查询订单' } },
];

describe('mobile recording adapter', () => {
  it('maps mobile recorder steps to shared events', () => {
    expect(mobileStepsToEvents(steps)).toEqual([
      { kind: 'mobile.tap', target: 'text=登录 || id=login' },
      { kind: 'mobile.tapAt', x: 100, y: 200 },
      { kind: 'mobile.longPress', target: 'class=item', durationMs: 900 },
      { kind: 'mobile.doubleTapAt', x: 50, y: 60 },
      {
        kind: 'mobile.swipe',
        fromX: 10,
        fromY: 20,
        toX: 30,
        toY: 40,
        durationMs: 350,
      },
      { kind: 'mobile.input', value: '查询订单' },
    ]);
  });

  it('builds a valid workflow with mobile nodes', () => {
    const { workflow } = buildMobileRecordedWorkflow(steps, { name: '移动录制' });

    expect(workflow.nodes.map((node) => node.type)).toEqual([
      'mobile.tap',
      'mobile.tapAt',
      'mobile.longPress',
      'mobile.doubleTapAt',
      'mobile.swipe',
      'mobile.input',
    ]);
    expect(validateWorkflow(workflow).valid).toBe(true);
  });

  it('describes recorded steps for the live list', () => {
    expect(describeMobileStep({ type: 'mobile.tapAt', params: { x: 100, y: 200 } })).toContain(
      '100',
    );
    expect(describeMobileStep({ type: 'mobile.input', params: { text: '查询订单' } })).toContain(
      '查询订单',
    );
  });

  it('ignores unknown and empty steps', () => {
    expect(
      mobileStepsToEvents([
        { type: 'mobile.unknown', params: {} },
        { type: 'mobile.tap', params: {} },
      ]),
    ).toEqual([]);
  });
});

describe('mobile pinch mapping', () => {
  it('builds a mobile.pinch step', () => {
    const { workflow } = buildMobileRecordedWorkflow([
      { type: 'mobile.pinch', params: { x: 100, y: 200, scale: 2.5, durationMs: 300 } },
    ]);
    expect(workflow.nodes[0]?.type).toBe('mobile.pinch');
    expect(workflow.nodes[0]?.params).toMatchObject({
      x: 100,
      y: 200,
      scale: 2.5,
      durationMs: 300,
    });
    expect(validateWorkflow(workflow).valid).toBe(true);
  });
});
