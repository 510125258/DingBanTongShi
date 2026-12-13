import { describe, expect, it } from 'vitest';

import { flowSvg } from './exportImage';
import { addDraftEdge, addStep, createAnnotation, createDraft, createGroup } from './model';

describe('flow image export', () => {
  it('renders steps, edges, groups and annotations into an SVG', () => {
    let draft = createDraft('订单处理');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    draft = addStep(draft, 'browser-click', { target: '登录' });
    draft = addDraftEdge(
      draft,
      draft.steps[0]!.id,
      draft.steps[1]!.id,
      '{{__lastCondition}} == true',
    );
    draft = {
      ...draft,
      groups: [...(draft.groups ?? []), { ...createGroup({ x: 0, y: 0 }), title: '登录区域' }],
      annotations: [
        ...(draft.annotations ?? []),
        createAnnotation({ x: 340, y: 20 }, '先检查网络'),
      ],
    };

    const image = flowSvg(draft);

    expect(image.width).toBeGreaterThan(480);
    expect(image.height).toBeGreaterThan(320);
    expect(image.svg).toContain('<svg');
    expect(image.svg).toContain('订单处理');
    expect(image.svg).toContain('登录区域');
    expect(image.svg).toContain('先检查网络');
    expect(image.svg).toContain('marker-end="url(#arrow)"');
    expect(image.svg).toContain('是');
  });

  it('escapes user controlled text', () => {
    let draft = createDraft('<script>alert(1)</script>');
    draft = addStep(draft, 'browser-open', { url: 'https://example.com' });
    const image = flowSvg(draft);

    expect(image.svg).not.toContain('<script>');
    expect(image.svg).toContain('&lt;script&gt;');
  });
});
