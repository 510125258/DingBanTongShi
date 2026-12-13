import { describe, expect, it } from 'vitest';

import { cleanupExpiredArtifacts } from '../src/artifactRetention';
import type { ArtifactStorage } from '../src/artifactStorage';
import type { ArtifactRecord } from '../src/store';

function record(id: string, daysAgo: number): ArtifactRecord {
  return {
    id,
    tenantId: 'tenant-yunfan',
    deviceId: 'device-yunfan-finance',
    summaryId: null,
    kind: 'screenshot',
    idempotencyKey: null,
    redaction: 'none',
    redactedAt: null,
    redactedBy: null,
    filename: `${id}.png`,
    contentType: 'image/png',
    size: 1,
    sha256: id,
    storageKey: `tenant-yunfan/device-yunfan-finance/${id}`,
    createdAt: new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000).toISOString(),
  };
}

describe('artifact retention', () => {
  it('deletes expired records and keeps recent ones', async () => {
    const deleted: string[] = [];
    const storage: ArtifactStorage = {
      async put() {},
      async get() {
        return null;
      },
      async delete(key) {
        deleted.push(key);
      },
    };
    const result = await cleanupExpiredArtifacts(
      [record('old', 40), record('fresh', 2)],
      storage,
      30,
    );
    expect(result.removed).toBe(1);
    expect(result.remaining.map((item) => item.id)).toEqual(['fresh']);
    expect(deleted).toEqual(['tenant-yunfan/device-yunfan-finance/old']);
  });

  it('applies a per-tenant retention window', async () => {
    const deleted: string[] = [];
    const storage: ArtifactStorage = {
      async put() {},
      async get() {
        return null;
      },
      async delete(key) {
        deleted.push(key);
      },
    };
    const records = [
      { ...record('tenant-a-old', 10), tenantId: 'tenant-a' },
      { ...record('tenant-b-old', 10), tenantId: 'tenant-b' },
    ];

    const result = await cleanupExpiredArtifacts(records, storage, (tenantId) =>
      tenantId === 'tenant-a' ? 5 : 30,
    );

    expect(result.removed).toBe(1);
    expect(deleted).toEqual(['tenant-yunfan/device-yunfan-finance/tenant-a-old']);
    expect(result.remaining.map((item) => item.id)).toEqual(['tenant-b-old']);
  });

  it('does nothing when retention is disabled', async () => {
    const deleted: string[] = [];
    const storage: ArtifactStorage = {
      async put() {},
      async get() {
        return null;
      },
      async delete(key) {
        deleted.push(key);
      },
    };
    const result = await cleanupExpiredArtifacts([record('old', 400)], storage, 0);
    expect(result.removed).toBe(0);
    expect(deleted).toEqual([]);
  });
});
