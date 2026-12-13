import type { Robot, RunSummary, SloConfig, WorkQueueItem } from '@dingbantongshi/cloud-domain';

import type { ArtifactRecord } from './store.js';

export interface SloAlert {
  code: 'success_rate' | 'p95_duration' | 'queue_wait' | 'dead_letter' | 'pending_redaction';
  severity: 'warning' | 'breach';
  actual: number;
  target: number;
}

export interface SloResult {
  key: SloAlert['code'];
  actual: number;
  target: number;
  status: 'pass' | 'warn' | 'breach' | 'unknown';
}

export interface DailyMetric {
  date: string;
  runs: number;
  successRate: number;
  averageDurationMs: number;
}

export interface TenantMetrics {
  window: { from: string; to: string };
  runs: {
    total: number;
    success: number;
    failed: number;
    cancelled: number;
    successRate: number;
    p50DurationMs: number;
    p95DurationMs: number;
  };
  queue: {
    total: number;
    pending: number;
    processing: number;
    success: number;
    failed: number;
    deadLetter: number;
    averageWaitMs: number;
    maxWaitMs: number;
  };
  robots: {
    total: number;
    online: number;
    busy: number;
    draining: number;
    offline: number;
    disabled: number;
  };
  evidence: {
    total: number;
    bytes: number;
    pendingRedaction: number;
  };
  topErrors: Array<{ code: string; count: number }>;
  daily: DailyMetric[];
  slo: SloResult[];
  alerts: SloAlert[];
}

export interface MetricsInput {
  summaries: RunSummary[];
  queueItems: WorkQueueItem[];
  robots: Robot[];
  artifacts: ArtifactRecord[];
  slo: SloConfig;
  from: number;
  to: number;
  offlineMs?: number;
  now?: number;
}

export function defaultSloConfig(tenantId: string): SloConfig {
  return {
    tenantId,
    successRateTarget: 0.9,
    p95DurationMs: 120_000,
    maxQueueWaitMs: 60_000,
    webhookUrl: '',
    webhookSecretCiphertext: null,
    enabled: true,
    alertCooldownMs: 15 * 60 * 1000,
    lastAlertAt: null,
    lastAlertFingerprint: null,
    lastAlertStatus: null,
    lastAlertError: null,
    updatedAt: new Date(0).toISOString(),
    updatedBy: 'system',
  };
}

function percentile(values: number[], ratio: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1));
  return sorted[index] ?? 0;
}

function robotStatus(
  robot: Robot,
  now: number,
  offlineMs: number,
): 'online' | 'busy' | 'draining' | 'offline' | 'disabled' {
  if (robot.draining) return 'draining';
  if (robot.status === 'disabled') return 'disabled';
  if (!robot.lastHeartbeatAt) return 'offline';
  if (now - new Date(robot.lastHeartbeatAt).getTime() > offlineMs) return 'offline';
  return robot.status === 'busy' ? 'busy' : 'online';
}

export function buildTenantMetrics(input: MetricsInput): TenantMetrics {
  const now = input.now ?? Date.now();
  const offlineMs = input.offlineMs ?? 120_000;
  const inWindow = (value: string | null): boolean => {
    if (!value) return false;
    const time = new Date(value).getTime();
    return Number.isFinite(time) && time >= input.from && time <= input.to;
  };
  const summaries = input.summaries.filter((summary) => inWindow(summary.startedAt));
  const success = summaries.filter((summary) => summary.status === 'success').length;
  const failed = summaries.filter((summary) => summary.status === 'failed').length;
  const cancelled = summaries.filter((summary) => summary.status === 'cancelled').length;
  const durations = summaries.map((summary) => Math.max(0, summary.durationMs));
  const queueItems = input.queueItems.filter((item) => inWindow(item.createdAt));
  const waits = queueItems.map((item) => {
    const created = new Date(item.createdAt).getTime();
    const finished = item.startedAt ? new Date(item.startedAt).getTime() : now;
    return Math.max(0, finished - created);
  });
  const robots = input.robots.map((robot) => robotStatus(robot, now, offlineMs));
  const artifacts = input.artifacts.filter((artifact) => inWindow(artifact.createdAt));
  const errorCounts = new Map<string, number>();
  for (const summary of summaries) {
    if (summary.status !== 'failed') continue;
    const code = summary.errorCode || 'UNKNOWN';
    errorCounts.set(code, (errorCounts.get(code) ?? 0) + 1);
  }

  const dailyMap = new Map<string, { runs: number; success: number; duration: number }>();
  for (const summary of summaries) {
    const date = summary.startedAt.slice(0, 10);
    const bucket = dailyMap.get(date) ?? { runs: 0, success: 0, duration: 0 };
    bucket.runs += 1;
    bucket.success += summary.status === 'success' ? 1 : 0;
    bucket.duration += summary.durationMs;
    dailyMap.set(date, bucket);
  }
  const daily = [...dailyMap.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, bucket]) => ({
      date,
      runs: bucket.runs,
      successRate: bucket.runs === 0 ? 0 : bucket.success / bucket.runs,
      averageDurationMs: bucket.runs === 0 ? 0 : Math.round(bucket.duration / bucket.runs),
    }));

  const totalRuns = summaries.length;
  const successRate = totalRuns === 0 ? 0 : success / totalRuns;
  const p95DurationMs = percentile(durations, 0.95);
  const maxWaitMs = waits.length === 0 ? 0 : Math.max(...waits);
  const averageWaitMs =
    waits.length === 0
      ? 0
      : Math.round(waits.reduce((sum, value) => sum + value, 0) / waits.length);
  const deadLetter = queueItems.filter((item) => item.status === 'dead_letter').length;
  const pendingRedaction = artifacts.filter((artifact) => artifact.redaction === 'pending').length;

  const slo: SloResult[] = [];
  const alerts: SloAlert[] = [];
  if (totalRuns === 0) {
    slo.push({
      key: 'success_rate',
      actual: 0,
      target: input.slo.successRateTarget,
      status: 'unknown',
    });
    slo.push({
      key: 'p95_duration',
      actual: 0,
      target: input.slo.p95DurationMs,
      status: 'unknown',
    });
  } else {
    const successStatus =
      successRate < input.slo.successRateTarget
        ? 'breach'
        : successRate < input.slo.successRateTarget + 0.05
          ? 'warn'
          : 'pass';
    slo.push({
      key: 'success_rate',
      actual: successRate,
      target: input.slo.successRateTarget,
      status: successStatus,
    });
    if (successStatus === 'breach') {
      alerts.push({
        code: 'success_rate',
        severity: 'breach',
        actual: successRate,
        target: input.slo.successRateTarget,
      });
    }
    const p95Status =
      p95DurationMs > input.slo.p95DurationMs
        ? 'breach'
        : p95DurationMs > input.slo.p95DurationMs * 0.8
          ? 'warn'
          : 'pass';
    slo.push({
      key: 'p95_duration',
      actual: p95DurationMs,
      target: input.slo.p95DurationMs,
      status: p95Status,
    });
    if (p95Status === 'breach') {
      alerts.push({
        code: 'p95_duration',
        severity: 'breach',
        actual: p95DurationMs,
        target: input.slo.p95DurationMs,
      });
    }
  }
  const queueStatus =
    maxWaitMs > input.slo.maxQueueWaitMs
      ? 'breach'
      : maxWaitMs > input.slo.maxQueueWaitMs * 0.8
        ? 'warn'
        : 'pass';
  slo.push({
    key: 'queue_wait',
    actual: maxWaitMs,
    target: input.slo.maxQueueWaitMs,
    status: queueItems.length === 0 ? 'unknown' : queueStatus,
  });
  if (queueItems.length > 0 && queueStatus === 'breach') {
    alerts.push({
      code: 'queue_wait',
      severity: 'breach',
      actual: maxWaitMs,
      target: input.slo.maxQueueWaitMs,
    });
  }
  if (deadLetter > 0) {
    alerts.push({ code: 'dead_letter', severity: 'warning', actual: deadLetter, target: 0 });
  }
  if (pendingRedaction > 0) {
    alerts.push({
      code: 'pending_redaction',
      severity: 'warning',
      actual: pendingRedaction,
      target: 0,
    });
  }

  return {
    window: { from: new Date(input.from).toISOString(), to: new Date(input.to).toISOString() },
    runs: {
      total: totalRuns,
      success,
      failed,
      cancelled,
      successRate,
      p50DurationMs: percentile(durations, 0.5),
      p95DurationMs,
    },
    queue: {
      total: queueItems.length,
      pending: queueItems.filter((item) => item.status === 'pending').length,
      processing: queueItems.filter((item) => item.status === 'processing').length,
      success: queueItems.filter((item) => item.status === 'success').length,
      failed: queueItems.filter((item) => item.status === 'failed').length,
      deadLetter,
      averageWaitMs,
      maxWaitMs,
    },
    robots: {
      total: robots.length,
      online: robots.filter((status) => status === 'online').length,
      busy: robots.filter((status) => status === 'busy').length,
      draining: robots.filter((status) => status === 'draining').length,
      offline: robots.filter((status) => status === 'offline').length,
      disabled: robots.filter((status) => status === 'disabled').length,
    },
    evidence: {
      total: artifacts.length,
      bytes: artifacts.reduce((sum, artifact) => sum + artifact.size, 0),
      pendingRedaction,
    },
    topErrors: [...errorCounts.entries()]
      .map(([code, count]) => ({ code, count }))
      .sort((left, right) => right.count - left.count || left.code.localeCompare(right.code))
      .slice(0, 10),
    daily,
    slo,
    alerts,
  };
}
