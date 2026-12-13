import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  __resetMobileSelectorStatsCacheForTests,
  rankMobileStrategies,
  recordMobileStrategy,
} from '../../src/selectorStats';

let directory = '';

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'dingbantongshi-mobile-selector-'));
  process.env.DINGBANTONGSHI_MOBILE_SELECTOR_STATS = join(directory, 'stats.json');
  __resetMobileSelectorStatsCacheForTests();
});

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
  delete process.env.DINGBANTONGSHI_MOBILE_SELECTOR_STATS;
});

describe('mobile selector ranking', () => {
  it('keeps authored order without evidence', () => {
    expect(rankMobileStrategies('text=登录 || id=login', ['text=登录', 'id=login'])).toEqual([
      'text=登录',
      'id=login',
    ]);
  });

  it('moves successful strategies first', () => {
    const target = 'text=报表 || id=report';
    recordMobileStrategy(target, 'text=报表', false);
    recordMobileStrategy(target, 'id=report', true);
    expect(rankMobileStrategies(target, ['text=报表', 'id=report'])).toEqual([
      'id=report',
      'text=报表',
    ]);
  });
});
