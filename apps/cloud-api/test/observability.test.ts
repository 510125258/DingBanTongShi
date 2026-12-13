import { describe, expect, it } from 'vitest';

import type { Robot, RunSummary, SloConfig, WorkQueueItem } from '@dingbantongshi/cloud-domain';

import { buildTenantMetrics } from '../src/observability';
import type { ArtifactRecord } from '../src/store';

const now = Date.parse('2026-12-10T00:00:00.000Z');
const slo: SloConfig = {
  tenantId: 'tenant-test',
  successRateTarget: 0.9,
  p95DurationMs: 5000,
  maxQueueWaitMs: 1000,
  webhookUrl: '',
  webhookSecretCiphertext: null,
  enabled: true,
  alertCooldownMs: 900000,
  lastAlertAt: null,
  lastAlertFingerprint: null,
  lastAlertStatus: null,
  lastAlertError: null,
  updatedAt: new Date(0).toISOString(),
  updatedBy: 'system',
};

function summary(
  id: string,
  status: RunSummary['status'],
  durationMs: number,
  startedAt: string,
  errorCode: string | null = null,
): RunSummary {
  return {
    id,
    tenantId: 'tenant-test',
    deviceId: 'device-1',
    taskId: 'task-1',
    taskName: 'Task',
    status,
    startedAt,
    durationMs,
    trigger: 'manual',
    errorCode,
    uploadedAt: startedAt,
  };
}

function queueItem(
  id: string,
  status: WorkQueueItem['status'],
  createdAt: string,
  startedAt: string | null,
): WorkQueueItem {
  return {
    id,
    tenantId: 'tenant-test',
    queueId: 'queue-1',
    status,
    priority: 0,
    payload: {},
    reference: null,
    attempts: 0,
    maxAttempts: 3,
    idempotencyKey: null,
    robotId: null,
    leaseExpiresAt: null,
    lastError: null,
    result: null,
    createdBy: 'owner@example.com',
    createdAt,
    startedAt,
    finishedAt: null,
    updatedAt: createdAt,
  };
}

function robot(id: string, status: Robot['status'], lastHeartbeatAt: string): Robot {
  return {
    id,
    tenantId: 'tenant-test',
    name: id,
    deviceId: null,
    groupId: null,
    status,
    version: '1.0.0',
    capabilities: [],
    lastHeartbeatAt,
    draining: false,
    createdAt: lastHeartbeatAt,
  };
}

function artifact(id: string, redaction: ArtifactRecord['redaction']): ArtifactRecord {
  return {
    id,
    tenantId: 'tenant-test',
    deviceId: 'device-1',
    summaryId: null,
    kind: 'screenshot',
    idempotencyKey: null,
    redaction,
    redactedAt: null,
    redactedBy: null,
    filename: `${id}.png`,
    contentType: 'image/png',
    size: 100,
    sha256: id,
    storageKey: `tenant-test/device-1/${id}`,
    createdAt: '2026-12-09T10:00:00.000Z',
  };
}

describe('observability metrics', () => {
  it('aggregates runs, queue waits, robots, evidence and SLO breaches', () => {
    const metrics = buildTenantMetrics({
      summaries: [
        summary('r1', 'success', 1000, '2026-12-09T10:00:00.000Z'),
        summary('r2', 'success', 2000, '2026-12-09T11:00:00.000Z'),
        summary('r3', 'success', 9000, '2026-12-09T12:00:00.000Z'),
        summary('r4', 'failed', 3000, '2026-12-09T13:00:00.000Z', 'TIMEOUT'),
      ],
      queueItems: [
        queueItem('q1', 'success', '2026-12-09T10:00:00.000Z', '2026-12-09T10:00:02.000Z'),
        queueItem('q2', 'dead_letter', '2026-12-09T11:00:00.000Z', '2026-12-09T11:00:03.000Z'),
        queueItem('q3', 'pending', '2026-12-09T23:59:00.000Z', null),
      ],
      robots: [
        robot('robot-online', 'online', '2026-12-09T23:59:30.000Z'),
        robot('robot-busy', 'busy', '2026-12-09T23:59:30.000Z'),
        robot('robot-offline', 'online', '2026-12-09T10:00:00.000Z'),
      ],
      artifacts: [artifact('a1', 'pending'), artifact('a2', 'redacted')],
      slo,
      from: Date.parse('2026-12-09T00:00:00.000Z'),
      to: now,
      now,
      offlineMs: 120_000,
    });

    expect(metrics.runs.total).toBe(4);
    expect(metrics.runs.successRate).toBeCloseTo(0.75);
    expect(metrics.runs.p95DurationMs).toBe(9000);
    expect(metrics.queue.deadLetter).toBe(1);
    expect(metrics.queue.maxWaitMs).toBeGreaterThan(1000);
    expect(metrics.robots.online).toBe(1);
    expect(metrics.robots.busy).toBe(1);
    expect(metrics.robots.offline).toBe(1);
    expect(metrics.evidence.pendingRedaction).toBe(1);
    expect(metrics.topErrors).toEqual([{ code: 'TIMEOUT', count: 1 }]);
    expect(metrics.alerts.map((alert) => alert.code)).toEqual(
      expect.arrayContaining([
        'success_rate',
        'p95_duration',
        'queue_wait',
        'dead_letter',
        'pending_redaction',
      ]),
    );
  });

  it('marks SLO values unknown when there is no data', () => {
    const metrics = buildTenantMetrics({
      summaries: [],
      queueItems: [],
      robots: [],
      artifacts: [],
      slo,
      from: now - 86_400_000,
      to: now,
      now,
    });
    expect(metrics.slo.find((item) => item.key === 'success_rate')?.status).toBe('unknown');
    expect(metrics.slo.find((item) => item.key === 'queue_wait')?.status).toBe('unknown');
    expect(metrics.daily).toEqual([]);
  });
});
