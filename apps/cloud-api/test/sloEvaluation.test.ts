import { describe, expect, it } from 'vitest';

import { generateSigningKeyPair } from '@dingbantongshi/cloud-domain';

import { defaultSloConfig } from '../src/observability';
import { evaluateTenantSlo } from '../src/sloEvaluation';
import { CloudStore } from '../src/store';

function storeWithSlo(): { store: CloudStore; now: number } {
  const store = new CloudStore(generateSigningKeyPair());
  store.seed();
  const now = Date.now();
  store.sloConfigs.push({
    ...defaultSloConfig('tenant-yunfan'),
    successRateTarget: 1,
    p95DurationMs: 1000,
    maxQueueWaitMs: 1000,
    webhookUrl: 'https://example.com/alerts',
    alertCooldownMs: 60_000,
    updatedAt: new Date(now).toISOString(),
    updatedBy: 'owner@yunfan.example',
  });
  return { store, now };
}

describe('SLO evaluation', () => {
  it('sends an alert and suppresses the same alert during the cooldown', async () => {
    const { store, now } = storeWithSlo();
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return { ok: true, status: 200 } as Response;
    }) as typeof fetch;

    const first = await evaluateTenantSlo(store, 'tenant-yunfan', {
      manual: true,
      now,
      fetchImpl,
    });
    expect(first.delivery?.sent).toBe(true);
    expect(first.metrics.alerts.length).toBeGreaterThan(0);
    expect(store.sloConfigs[0]?.lastAlertStatus).toBe('sent');
    expect(store.sloConfigs[0]?.lastAlertFingerprint).toBe(first.fingerprint);

    const second = await evaluateTenantSlo(store, 'tenant-yunfan', {
      now,
      fetchImpl,
    });
    expect(second.delivery?.skipped).toBe(true);
    expect(calls).toBe(1);
  });

  it('sends again after the cooldown expires', async () => {
    const { store, now } = storeWithSlo();
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return { ok: true, status: 200 } as Response;
    }) as typeof fetch;

    await evaluateTenantSlo(store, 'tenant-yunfan', { manual: true, now, fetchImpl });
    const later = await evaluateTenantSlo(store, 'tenant-yunfan', {
      now: now + 61_000,
      fetchImpl,
    });
    expect(later.delivery?.sent).toBe(true);
    expect(calls).toBe(2);
  });
});
