import { describe, expect, it } from 'vitest';

import { sanitizeRuntimeVariables } from './runtimePreviewStore';

describe('runtime preview store', () => {
  it('caps tables and strings and drops sensitive names', () => {
    const sanitized = sanitizeRuntimeVariables({
      table: Array.from({ length: 40 }, (_, index) => [index, 'x']),
      text: 'x'.repeat(1200),
      password: 'secret',
      count: 12,
    });

    expect((sanitized.table as unknown[][]).length).toBe(30);
    expect((sanitized.table as unknown[][])[0]?.length).toBe(2);
    expect(String(sanitized.text).length).toBeLessThan(1100);
    expect(sanitized.password).toBeUndefined();
    expect(sanitized.count).toBe(12);
  });
});
