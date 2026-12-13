import { describe, expect, it } from 'vitest';

import { formatLogLine } from './logFormat';

describe('formatLogLine', () => {
  it('formats a log record with context', () => {
    expect(
      formatLogLine({
        time: '2026-12-07T00:00:00.000Z',
        level: 'info',
        message: 'task started',
        context: { workflowId: 'wf-1' },
      }),
    ).toBe('[2026-12-07T00:00:00.000Z] [info] task started {"workflowId":"wf-1"}');
  });

  it('omits empty context', () => {
    expect(
      formatLogLine({
        time: '2026-12-07T00:00:00.000Z',
        level: 'warn',
        message: 'slow',
        context: {},
      }),
    ).toBe('[2026-12-07T00:00:00.000Z] [warn] slow');
  });
});
