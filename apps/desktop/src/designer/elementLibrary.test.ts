import { beforeEach, describe, expect, it } from 'vitest';

import { createElement, loadElements, strategyLabel, updateElement } from './elementLibrary';

describe('strategyLabel', () => {
  it('summarizes image strategies without exposing the data URL', () => {
    expect(strategyLabel('image=data:image/png;base64,AAAA')).toBe('图像');
    expect(strategyLabel('image@0.9=data:image/png;base64,AAAA')).toBe('图像（阈值 0.9）');
  });

  it('labels OCR and DOM strategies', () => {
    expect(strategyLabel('ocr=保存')).toBe('OCR：保存');
    expect(strategyLabel('css=#save')).toBe('css=#save');
  });
});

const storage = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  },
  window: { dispatchEvent: () => undefined },
});

beforeEach(() => {
  storage.clear();
});

describe('element records', () => {
  it('stores a captured thumbnail and clears it on update', () => {
    const element = createElement({
      name: '登录按钮',
      kind: 'web',
      strategies: ['css=#login', 'text=登录'],
      screenshot: 'data:image/png;base64,AAAA',
    });

    expect(loadElements()[0]?.screenshot).toBe('data:image/png;base64,AAAA');

    updateElement(element.id, {
      name: '登录按钮 2',
      strategies: ['css=#login'],
      screenshot: '',
    });

    const updated = loadElements()[0];
    expect(updated?.name).toBe('登录按钮 2');
    expect(updated?.screenshot).toBeUndefined();
  });
});
