import { describe, expect, it } from 'vitest';

import {
  assessSelectorRisks,
  collectBrowserSelectorTargets,
  type SelectorStat,
} from './selectorHealth';

function stat(target: string, strategy: string, success: number, failure: number): SelectorStat {
  const attempts = success + failure;
  return {
    target,
    strategy,
    success,
    failure,
    lastSuccess: 0,
    successRate: attempts === 0 ? 0 : success / attempts,
  };
}

describe('selector health checks', () => {
  it('collects unique browser targets only', () => {
    expect(
      collectBrowserSelectorTargets([
        { type: 'browser.click', params: { target: 'text=登录' } },
        { type: 'browser.type', params: { target: 'text=登录' } },
        { type: 'browser.open', params: { url: 'https://example.com' } },
        { type: 'desktop.click', params: { target: 'auto_id=ok' } },
      ]),
    ).toEqual(['text=登录']);
  });

  it('flags low success rates with enough attempts', () => {
    const targets = ['text=登录', 'css=#submit', 'text=偶然失败'];
    const risks = assessSelectorRisks(targets, [
      stat('text=登录', 'text=登录', 1, 5),
      stat('css=#submit', 'css=#submit', 9, 1),
      stat('text=偶然失败', 'text=偶然失败', 0, 2),
      stat('unrelated', 'unrelated', 0, 10),
    ]);

    expect(risks).toHaveLength(1);
    expect(risks[0]).toMatchObject({
      target: 'text=登录',
      strategy: 'text=登录',
      attempts: 6,
    });
    expect(risks[0]?.successRate).toBeCloseTo(1 / 6);
  });

  it('sorts the worst hotspots first', () => {
    const risks = assessSelectorRisks(['a', 'b'], [stat('a', 'css', 3, 3), stat('b', 'css', 0, 6)]);
    expect(risks.map((risk) => risk.target)).toEqual(['b', 'a']);
  });
});
