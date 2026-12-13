import { describe, expect, it } from 'vitest';

import { createLogger, redact, type LogRecord, type LogSink } from '../src/index';

function createMemorySink(): { records: LogRecord[]; sink: LogSink } {
  const records: LogRecord[] = [];
  return {
    records,
    sink: {
      write(record) {
        records.push(record);
      },
    },
  };
}

const fixedNow = () => new Date('2026-12-07T00:00:00.000Z');

describe('createLogger', () => {
  it('writes records at or above the configured level', () => {
    const { records, sink } = createMemorySink();
    const logger = createLogger({ level: 'info', sink, now: fixedNow });

    logger.debug('hidden');
    logger.info('visible');

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      level: 'info',
      message: 'visible',
      time: '2026-12-07T00:00:00.000Z',
    });
  });

  it('redacts secret-like keys in context', () => {
    const { records, sink } = createMemorySink();
    const logger = createLogger({ sink, now: fixedNow });

    logger.info('login', {
      username: 'alice',
      password: 'not-a-real-password',
      nested: {
        authorization: 'Bearer not-a-real-token',
        apiKey: 'not-a-real-key',
      },
    });

    expect(records[0]?.context).toEqual({
      username: 'alice',
      password: '[REDACTED]',
      nested: {
        authorization: '[REDACTED]',
        apiKey: '[REDACTED]',
      },
    });
  });

  it('merges child context', () => {
    const { records, sink } = createMemorySink();
    const logger = createLogger({ sink, now: fixedNow, context: { workflowId: 'wf-1' } });

    logger.child({ stepId: 'n1' }).warn('slow step', { durationMs: 1200 });

    expect(records[0]?.context).toEqual({
      workflowId: 'wf-1',
      stepId: 'n1',
      durationMs: 1200,
    });
  });
});

describe('redact', () => {
  it('handles circular references', () => {
    const value: { name: string; self?: unknown } = { name: 'loop' };
    value.self = value;

    expect(redact(value)).toEqual({
      name: 'loop',
      self: '[Circular]',
    });
  });

  it('leaves non-secret values intact', () => {
    expect(redact({ count: 2, enabled: true, note: 'ok' })).toEqual({
      count: 2,
      enabled: true,
      note: 'ok',
    });
  });
});
