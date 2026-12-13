import { describe, expect, it } from 'vitest';

import { buildRepairPrompt, parseRepairSelector } from '../../src/elementRepair';

describe('element repair', () => {
  const candidates = [
    {
      tag: 'button',
      text: '提交订单',
      selector: 'css=#submit',
      id: 'submit',
    },
  ];

  it('builds a repair prompt with the failed target and candidates', () => {
    const prompt = buildRepairPrompt('#old-submit', { url: 'https://example.com' }, candidates);
    expect(prompt.system).toContain('JSON');
    expect(prompt.prompt).toContain('#old-submit');
    expect(prompt.prompt).toContain('css=#submit');
  });

  it('parses a selector from a JSON response', () => {
    expect(parseRepairSelector('```json\n{"selector":"css=#submit","confidence":0.9}\n```')).toBe(
      'css=#submit',
    );
    expect(parseRepairSelector('{"selector":"text=提交","confidence":0.6}')).toBe('text=提交');
  });

  it('rejects low-confidence or invalid responses', () => {
    expect(parseRepairSelector('{"selector":"css=#submit","confidence":0.2}')).toBeUndefined();
    expect(parseRepairSelector('{"selector":"","confidence":0.9}')).toBeUndefined();
    expect(parseRepairSelector('not json')).toBeUndefined();
  });
});
