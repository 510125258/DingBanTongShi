import { describe, expect, it } from 'vitest';

import enUS from '../locales/en-US/translation.json';
import zhCN from '../locales/zh-CN/translation.json';
import { i18n } from './core';

function flatten(value: unknown, prefix = ''): string[] {
  if (typeof value === 'string') {
    return [prefix];
  }
  if (!value || typeof value !== 'object') {
    return [];
  }
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    flatten(child, prefix ? `${prefix}.${key}` : key),
  );
}

function leaves(value: unknown): Array<[string, string]> {
  if (typeof value === 'string') {
    return [['', value]];
  }
  if (!value || typeof value !== 'object') {
    return [];
  }
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    leaves(child).map(([path, text]): [string, string] => [path ? `${key}.${path}` : key, text]),
  );
}

describe('translation catalogs', () => {
  it('has the same keys in every language', () => {
    expect(flatten(enUS).sort()).toEqual(flatten(zhCN).sort());
  });

  it('has no empty messages', () => {
    for (const [key, text] of [...leaves(zhCN), ...leaves(enUS)]) {
      expect(text.trim(), key).not.toBe('');
    }
  });

  it('keeps Chinese out of the English catalog', () => {
    for (const [key, text] of leaves(enUS)) {
      expect(/[㐀-鿿]/.test(text), key).toBe(false);
    }
  });

  it('pluralizes interpolated counts', () => {
    expect(i18n.t('shell.status', { lng: 'en-US', status: 'Offline', count: 1 })).toBe(
      'Offline · 1 report pending',
    );
    expect(i18n.t('shell.status', { lng: 'en-US', status: 'Offline', count: 6 })).toBe(
      'Offline · 6 reports pending',
    );
    expect(i18n.t('shell.status', { lng: 'zh-CN', status: '离线', count: 6 })).toBe(
      '离线 · 6 条待补报',
    );
  });
});
