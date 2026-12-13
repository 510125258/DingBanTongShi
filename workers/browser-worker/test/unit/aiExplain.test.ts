import { describe, expect, it } from 'vitest';

import { buildFailurePrompt, parseFailureExplanation } from '../../src/aiExplain';

describe('failure explanation', () => {
  it('builds a prompt with the failure payload', () => {
    const prompt = buildFailurePrompt({ error: { code: 'ELEMENT_NOT_FOUND' } });

    expect(prompt.system).toContain('DingBanTongShi');
    expect(prompt.system).toContain('ELEMENT_NOT_FOUND');
    expect(prompt.prompt).toContain('ELEMENT_NOT_FOUND');
  });

  it('parses a JSON object wrapped in markdown fences', () => {
    const explanation = parseFailureExplanation(
      '```json\n{"summary":"按钮找不到","likelyCauses":["页面改版"],"actions":["检查元素","使用 OCR 兜底"],"retryAdvice":"更新元素后重试"}\n```',
    );

    expect(explanation.summary).toBe('按钮找不到');
    expect(explanation.likelyCauses).toEqual(['页面改版']);
    expect(explanation.actions).toHaveLength(2);
    expect(explanation.retryAdvice).toBe('更新元素后重试');
  });

  it('rejects invalid or incomplete results', () => {
    expect(() => parseFailureExplanation('not json')).toThrow();
    expect(() => parseFailureExplanation('{"likelyCauses":[]}')).toThrow('summary');
  });
});
