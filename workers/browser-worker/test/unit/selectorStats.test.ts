import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  __resetSelectorStatsCacheForTests,
  rankStrategies,
  recordStrategy,
  selectorStatsFile,
} from '../../src/selectorStats';

let directory = '';

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'dingbantongshi-selector-stats-'));
  process.env.DINGBANTONGSHI_SELECTOR_STATS = join(directory, 'stats.json');
  __resetSelectorStatsCacheForTests();
});

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
  delete process.env.DINGBANTONGSHI_SELECTOR_STATS;
});

describe('selector strategy ranking', () => {
  it('keeps authored order until a strategy has evidence', () => {
    const target = '#unknown || #stable';
    expect(rankStrategies(target, ['#unknown', '#stable'])).toEqual(['#unknown', '#stable']);
  });

  it('moves successful strategies ahead and persists the evidence', () => {
    const target = '#ranking || #target';
    recordStrategy(target, '#target', true);
    recordStrategy(target, '#ranking', false);

    expect(rankStrategies(target, ['#ranking', '#target'])).toEqual(['#target', '#ranking']);
    expect(selectorStatsFile().endsWith('stats.json')).toBe(true);
  });

  it('prefers the most recently successful strategy on equal scores', () => {
    const target = '#a || #b';
    recordStrategy(target, '#a', true);
    recordStrategy(target, '#b', true);
    expect(rankStrategies(target, ['#a', '#b'])).toEqual(['#b', '#a']);
  });
});
