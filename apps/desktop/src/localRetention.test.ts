import { describe, expect, it, vi } from 'vitest';

import { loadLocalRetention, RETENTION_KEY, saveLocalRetention } from './localRetention';

class FakeStorage {
  values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

describe('local retention', () => {
  it('defaults to 30 days and persists allowed values', () => {
    vi.stubGlobal('localStorage', new FakeStorage());
    expect(loadLocalRetention().days).toBe(30);
    expect(saveLocalRetention(7).days).toBe(7);
    expect(loadLocalRetention().days).toBe(7);
    expect(localStorage.getItem(RETENTION_KEY)).toBe('{"days":7}');
  });

  it('clamps unsupported values back to 30 days', () => {
    vi.stubGlobal('localStorage', new FakeStorage());
    localStorage.setItem(RETENTION_KEY, '{"days":2}');
    expect(loadLocalRetention().days).toBe(30);
    expect(saveLocalRetention(999).days).toBe(30);
  });
});
