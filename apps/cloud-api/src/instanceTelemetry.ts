export type InstanceLogLevel = 'debug' | 'info' | 'warn' | 'error';

export type InstanceRole = 'cloud-api' | 'worker' | 'runner' | 'gateway' | 'other';

export interface InstanceMetrics {
  cpuPercent: number;
  memoryMb: number;
  diskFreeMb: number;
  queueDepth: number;
  activeRuns: number;
  requestsPerMinute: number;
}

export interface InstanceRecord {
  id: string;
  version: string;
  role: InstanceRole;
  region: string;
  startedAt: string | null;
  lastHeartbeatAt: string;
  metrics: InstanceMetrics;
}

export interface InstanceLogRecord {
  id: string;
  instanceId: string;
  level: InstanceLogLevel;
  message: string;
  at: string;
  fields: Record<string, unknown>;
}

export interface CapacitySample {
  id: string;
  instanceId: string;
  at: string;
  metrics: InstanceMetrics;
}

export interface InstanceHeartbeatLog {
  level: InstanceLogLevel;
  message: string;
  at?: string;
  fields?: Record<string, unknown>;
}

export interface InstanceHeartbeatInput {
  instanceId: string;
  version: string;
  role: InstanceRole;
  region: string;
  startedAt: string | null;
  metrics: InstanceMetrics;
  logs: InstanceHeartbeatLog[];
}

export interface CapacityPoint {
  at: string;
  cpuPercent: number;
  memoryMb: number;
  queueDepth: number;
  activeRuns: number;
  samples: number;
}

export interface CapacityInstanceSummary {
  instanceId: string;
  samples: number;
  averageCpuPercent: number;
  maxCpuPercent: number;
  maxMemoryMb: number;
  maxQueueDepth: number;
  lastSampleAt: string | null;
}

export interface CapacityTrend {
  window: { from: string; to: string; bucketMs: number };
  series: CapacityPoint[];
  byInstance: CapacityInstanceSummary[];
  summary: {
    samples: number;
    instances: number;
    averageCpuPercent: number;
    maxCpuPercent: number;
    maxMemoryMb: number;
    maxQueueDepth: number;
  };
}

export const DEFAULT_INSTANCE_OFFLINE_MS = 120_000;
export const MAX_INSTANCE_LOGS = 10_000;
export const MAX_CAPACITY_SAMPLES = 20_000;
export const TELEMETRY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

const LOG_LEVELS: InstanceLogLevel[] = ['debug', 'info', 'warn', 'error'];
const INSTANCE_ROLES: InstanceRole[] = ['cloud-api', 'worker', 'runner', 'gateway', 'other'];

export function isLogLevel(value: unknown): value is InstanceLogLevel {
  return typeof value === 'string' && LOG_LEVELS.includes(value as InstanceLogLevel);
}

export function isInstanceRole(value: unknown): value is InstanceRole {
  return typeof value === 'string' && INSTANCE_ROLES.includes(value as InstanceRole);
}

export function instanceStatus(
  record: Pick<InstanceRecord, 'lastHeartbeatAt'>,
  now = Date.now(),
  offlineMs = DEFAULT_INSTANCE_OFFLINE_MS,
): 'online' | 'offline' {
  const last = new Date(record.lastHeartbeatAt).getTime();
  return Number.isFinite(last) && now - last <= offlineMs ? 'online' : 'offline';
}

function finiteMetric(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value * 100) / 100
    : fallback;
}

export function normalizeMetrics(value: unknown): InstanceMetrics {
  const record = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return {
    cpuPercent: finiteMetric(record.cpuPercent),
    memoryMb: finiteMetric(record.memoryMb),
    diskFreeMb: finiteMetric(record.diskFreeMb),
    queueDepth: finiteMetric(record.queueDepth),
    activeRuns: finiteMetric(record.activeRuns),
    requestsPerMinute: finiteMetric(record.requestsPerMinute),
  };
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return (
    Math.round((values.reduce((total, value) => total + value, 0) / values.length) * 100) / 100
  );
}

/**
 * Aggregates raw capacity samples into evenly spaced buckets. The bucket size
 * grows automatically so a long window still returns at most `points` items.
 */
export function buildCapacityTrend(input: {
  samples: CapacitySample[];
  from: number;
  to: number;
  instanceId?: string;
  points?: number;
}): CapacityTrend {
  const from = Math.min(input.from, input.to);
  const to = Math.max(input.from, input.to);
  const points = Math.max(2, Math.min(240, input.points ?? 120));
  const span = Math.max(1, to - from);
  const bucketMs = Math.max(60_000, Math.ceil(span / points / 60_000) * 60_000);
  const filtered = input.samples.filter((sample) => {
    if (input.instanceId && sample.instanceId !== input.instanceId) return false;
    const at = new Date(sample.at).getTime();
    return Number.isFinite(at) && at >= from && at <= to;
  });

  const buckets = new Map<number, CapacitySample[]>();
  for (const sample of filtered) {
    const at = new Date(sample.at).getTime();
    const bucket = Math.floor((at - from) / bucketMs) * bucketMs + from;
    const list = buckets.get(bucket) ?? [];
    list.push(sample);
    buckets.set(bucket, list);
  }
  const series: CapacityPoint[] = [...buckets.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, samples]) => ({
      at: new Date(
        Math.max(...samples.map((sample) => new Date(sample.at).getTime())),
      ).toISOString(),
      cpuPercent: average(samples.map((sample) => sample.metrics.cpuPercent)),
      memoryMb: Math.max(...samples.map((sample) => sample.metrics.memoryMb)),
      queueDepth: average(samples.map((sample) => sample.metrics.queueDepth)),
      activeRuns: average(samples.map((sample) => sample.metrics.activeRuns)),
      samples: samples.length,
    }));

  const byInstanceMap = new Map<string, CapacitySample[]>();
  for (const sample of filtered) {
    const list = byInstanceMap.get(sample.instanceId) ?? [];
    list.push(sample);
    byInstanceMap.set(sample.instanceId, list);
  }
  const byInstance: CapacityInstanceSummary[] = [...byInstanceMap.entries()]
    .map(([instanceId, samples]) => {
      const lastSampleAt =
        samples.map((sample) => sample.at).sort((left, right) => right.localeCompare(left))[0] ??
        null;
      return {
        instanceId,
        samples: samples.length,
        averageCpuPercent: average(samples.map((sample) => sample.metrics.cpuPercent)),
        maxCpuPercent: Math.max(...samples.map((sample) => sample.metrics.cpuPercent)),
        maxMemoryMb: Math.max(...samples.map((sample) => sample.metrics.memoryMb)),
        maxQueueDepth: Math.max(...samples.map((sample) => sample.metrics.queueDepth)),
        lastSampleAt,
      };
    })
    .sort((left, right) => left.instanceId.localeCompare(right.instanceId));

  const allCpu = filtered.map((sample) => sample.metrics.cpuPercent);
  return {
    window: { from: new Date(from).toISOString(), to: new Date(to).toISOString(), bucketMs },
    series,
    byInstance,
    summary: {
      samples: filtered.length,
      instances: byInstance.length,
      averageCpuPercent: average(allCpu),
      maxCpuPercent: allCpu.length === 0 ? 0 : Math.max(...allCpu),
      maxMemoryMb:
        filtered.length === 0 ? 0 : Math.max(...filtered.map((sample) => sample.metrics.memoryMb)),
      maxQueueDepth:
        filtered.length === 0
          ? 0
          : Math.max(...filtered.map((sample) => sample.metrics.queueDepth)),
    },
  };
}
