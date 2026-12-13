import { describe, expect, it } from 'vitest';

import {
  applyLocalBackup,
  BACKUP_FORMAT,
  buildLocalBackup,
  parseLocalBackup,
  summarizeBackup,
} from './localBackup';

class FakeStorage {
  values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

describe('local backup', () => {
  it('backs up local assets and excludes cloud sessions', () => {
    const storage = new FakeStorage();
    storage.setItem(
      'dingbantongshi.runtime.workspace.v1',
      JSON.stringify({ tasks: [{ id: 'a' }], runs: [] }),
    );
    storage.setItem(
      'dingbantongshi.designer.workspace.v1',
      JSON.stringify({ drafts: [{ id: 'd1' }, { id: 'd2' }], versions: {} }),
    );
    storage.setItem('dingbantongshi.element-library.v1', JSON.stringify([{ id: 'e1' }]));
    storage.setItem('dingbantongshi.cloud.session.v1', '{"token":"secret"}');
    storage.setItem('dingbantongshi.keep-browser-open', 'true');

    const backup = buildLocalBackup(storage);
    expect(backup.format).toBe(BACKUP_FORMAT);
    expect(backup.data['dingbantongshi.cloud.session.v1']).toBeUndefined();
    expect(summarizeBackup(backup)).toEqual({ tasks: 1, drafts: 2, elements: 1 });
  });

  it('round-trips through JSON and clears missing keys', () => {
    const source = new FakeStorage();
    source.setItem('dingbantongshi.keep-browser-open', 'true');
    source.setItem('dingbantongshi.element-library.v1', '[]');
    const pkg = parseLocalBackup(JSON.stringify(buildLocalBackup(source)));

    const target = new FakeStorage();
    target.setItem('dingbantongshi.failure-alert.v1', '{"enabled":true}');
    const restored = applyLocalBackup(pkg, target);

    expect(restored).toBe(2);
    expect(target.getItem('dingbantongshi.keep-browser-open')).toBe('true');
    expect(target.getItem('dingbantongshi.failure-alert.v1')).toBeNull();
  });

  it('rejects invalid backup files', () => {
    expect(() => parseLocalBackup('{}')).toThrow('顶班同事');
    expect(() =>
      parseLocalBackup(
        JSON.stringify({ format: BACKUP_FORMAT, version: 1, data: { unknown: 'x' } }),
      ),
    ).toThrow('未知配置');
  });
});
