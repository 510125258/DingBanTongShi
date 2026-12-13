import { describe, expect, it } from 'vitest';

import {
  buildCapacityTrend,
  instanceStatus,
  normalizeMetrics,
  type CapacitySample,
} from '../src/instanceTelemetry';

const base = Date.parse('2026-12-10T00:00:00.000Z');

function sample(
  instanceId: string,
  offsetMs: number,
  cpuPercent: number,
  memoryMb: number,
  queueDepth: number,
): CapacitySample {
  return {
    id: `${instanceId}-${offsetMs}`,
    instanceId,
    at: new Date(base + offsetMs).toISOString(),
    metrics: {
      cpuPercent,
      memoryMb,
      diskFreeMb: 1000,
      queueDepth,
      activeRuns: 1,
      requestsPerMinute: 60,
    },
  };
}

describe('capacity trend aggregation', () => {
  it('buckets samples, averages CPU and keeps memory and queue peaks', () => {
    const trend = buildCapacityTrend({
      samples: [
        sample('api-a', 0, 10, 100, 1),
        sample('api-a', 30_000, 30, 140, 3),
        sample('api-a', 3_600_000, 50, 200, 2),
        sample('api-b', 3_660_000, 70, 300, 5),
      ],
      from: base,
      to: base + 24 * 3_600_000,
      points: 24,
    });

    expect(trend.window.bucketMs).toBe(3_600_000);
    expect(trend.series).toHaveLength(2);
    expect(trend.series[0]).toMatchObject({
      cpuPercent: 20,
      memoryMb: 140,
      queueDepth: 2,
      samples: 2,
    });
    expect(trend.series[1]).toMatchObject({
      cpuPercent: 60,
      memoryMb: 300,
      samples: 2,
    });
    expect(trend.summary).toMatchObject({
      samples: 4,
      instances: 2,
      averageCpuPercent: 40,
      maxCpuPercent: 70,
      maxMemoryMb: 300,
      maxQueueDepth: 5,
    });
    expect(trend.byInstance.map((item) => item.instanceId)).toEqual(['api-a', 'api-b']);
  });

  it('filters by instance and ignores samples outside the window', () => {
    const trend = buildCapacityTrend({
      samples: [
        sample('api-a', 0, 20, 100, 1),
        sample('api-b', 0, 40, 200, 2),
        sample('api-a', -60_000, 90, 900, 9),
      ],
      from: base,
      to: base + 3_600_000,
      instanceId: 'api-a',
      points: 20,
    });

    expect(trend.summary.samples).toBe(1);
    expect(trend.summary.instances).toBe(1);
    expect(trend.summary.maxCpuPercent).toBe(20);
    expect(trend.series).toHaveLength(1);
  });

  it('returns an empty trend without samples', () => {
    const trend = buildCapacityTrend({
      samples: [],
      from: base,
      to: base + 60_000,
    });
    expect(trend.series).toEqual([]);
    expect(trend.summary.samples).toBe(0);
  });
});

describe('telemetry helpers', () => {
  it('marks instances offline after the threshold', () => {
    const now = Date.parse('2026-12-10T00:05:00.000Z');
    expect(instanceStatus({ lastHeartbeatAt: new Date(now - 30_000).toISOString() }, now)).toBe(
      'online',
    );
    expect(instanceStatus({ lastHeartbeatAt: new Date(now - 180_000).toISOString() }, now)).toBe(
      'offline',
    );
  });

  it('normalizes missing and invalid metrics to zero', () => {
    expect(normalizeMetrics({ cpuPercent: 12.345, memoryMb: -1, queueDepth: 2 })).toEqual({
      cpuPercent: 12.35,
      memoryMb: 0,
      diskFreeMb: 0,
      queueDepth: 2,
      activeRuns: 0,
      requestsPerMinute: 0,
    });
  });
});
