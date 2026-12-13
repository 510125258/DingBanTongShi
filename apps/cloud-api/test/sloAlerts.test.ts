import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { deliverSloWebhook } from '../src/sloAlerts';

describe('SLO webhook delivery', () => {
  it('retries a transient failure and succeeds', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const result = await deliverSloWebhook(
      'https://example.com/alerts',
      { ok: true },
      {
        fetchImpl: (async () => {
          calls += 1;
          if (calls < 3) return new Response('busy', { status: 503 });
          return new Response('ok', { status: 200 });
        }) as typeof fetch,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      },
    );

    expect(result).toEqual({ sent: true, attempts: 3, status: 200 });
    expect(calls).toBe(3);
    expect(sleeps).toEqual([500, 1000]);
  });

  it('signs the request when a secret is configured', async () => {
    let captured: Record<string, string> = {};
    const result = await deliverSloWebhook(
      'https://example.com/alerts',
      { value: 1 },
      {
        secret: 'signing-secret',
        timestamp: '1700000000',
        fetchImpl: (async (_url: string, init: RequestInit) => {
          captured = init.headers as Record<string, string>;
          return new Response('ok', { status: 200 });
        }) as typeof fetch,
      },
    );

    const body = JSON.stringify({ value: 1 });
    const expected = createHmac('sha256', 'signing-secret')
      .update(`1700000000.${body}`)
      .digest('hex');
    expect(result.sent).toBe(true);
    expect(captured['X-DingBanTongShi-Timestamp']).toBe('1700000000');
    expect(captured['X-DingBanTongShi-Signature']).toBe(`sha256=${expected}`);
  });

  it('returns the last error after exhausting retries', async () => {
    const result = await deliverSloWebhook(
      'https://example.com/alerts',
      {},
      {
        attempts: 2,
        fetchImpl: (async () => new Response('down', { status: 502 })) as typeof fetch,
        sleep: async () => undefined,
      },
    );

    expect(result.sent).toBe(false);
    expect(result.attempts).toBe(2);
    expect(result.status).toBe(502);
    expect(result.error).toContain('502');
  });
});
