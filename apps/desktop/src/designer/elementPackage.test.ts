import { describe, expect, it } from 'vitest';

import {
  buildElementPackage,
  ELEMENT_PACKAGE_FORMAT,
  mergeElements,
  mergeSharedElements,
  parseElementPackage,
} from './elementPackage';
import type { ElementRecord } from './elementLibrary';

function element(id: string, name: string, strategy = 'css=#login'): ElementRecord {
  return {
    id,
    name,
    kind: 'web',
    strategies: [strategy],
    createdAt: '2026-12-08T00:00:00.000Z',
    updatedAt: '2026-12-08T00:00:00.000Z',
  };
}

describe('element package', () => {
  it('round-trips elements', () => {
    const pkg = buildElementPackage([element('a', '登录按钮')]);
    const parsed = parseElementPackage(JSON.stringify(pkg));
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.name).toBe('登录按钮');
    expect(pkg.format).toBe(ELEMENT_PACKAGE_FORMAT);
  });

  it('rejects invalid packages', () => {
    expect(() => parseElementPackage('{}')).toThrow('顶班同事');
    expect(() =>
      parseElementPackage(
        JSON.stringify({
          format: ELEMENT_PACKAGE_FORMAT,
          version: 1,
          elements: [{ name: 'bad' }],
        }),
      ),
    ).toThrow('无效元素');
  });

  it('merges without duplicating equal elements', () => {
    const existing = [element('a', '登录按钮')];
    const imported = [
      element('a', '登录按钮'),
      element('b', '保存按钮', 'auto_id=saveButton'),
      element('a', '另一个按钮', 'css=#other'),
    ];
    const result = mergeElements(existing, imported);

    expect(result.added).toBe(2);
    expect(result.skipped).toBe(1);
    expect(result.elements).toHaveLength(3);
    expect(new Set(result.elements.map((item) => item.id)).size).toBe(3);
  });
});

describe('cloud element merge', () => {
  it('adds new cloud elements and updates newer cloud copies', () => {
    const local = [element('a', '登录按钮')];
    local[0]!.updatedAt = '2026-12-08T00:00:00.000Z';
    const result = mergeSharedElements(local, [
      {
        id: 'a',
        name: '登录按钮',
        kind: 'web',
        strategies: ['css=#login-new'],
        createdAt: '2026-12-08T00:00:00.000Z',
        updatedAt: '2026-12-08T02:00:00.000Z',
      },
      {
        id: 'b',
        name: '保存按钮',
        kind: 'desktop',
        strategies: ['auto_id=save'],
        createdAt: '2026-12-08T00:00:00.000Z',
        updatedAt: '2026-12-08T00:00:00.000Z',
      },
    ]);

    expect(result.updated).toBe(1);
    expect(result.added).toBe(1);
    expect(result.elements.find((item) => item.id === 'a')?.strategies).toEqual(['css=#login-new']);
    expect(result.elements.find((item) => item.id === 'b')?.kind).toBe('desktop');
  });
});
