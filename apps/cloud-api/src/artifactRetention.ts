import type { ArtifactRecord } from './store.js';
import type { ArtifactStorage } from './artifactStorage.js';

/**
 * Removes artifact metadata and stored objects older than the retention window.
 * Returns the surviving records so the caller can replace its in-memory array.
 */
export async function cleanupExpiredArtifacts(
  records: ArtifactRecord[],
  storage: ArtifactStorage,
  days: number | ((tenantId: string) => number),
  now = Date.now(),
): Promise<{ removed: number; remaining: ArtifactRecord[] }> {
  const daysFor = typeof days === 'number' ? () => days : days;
  const remaining: ArtifactRecord[] = [];
  let removed = 0;
  for (const record of records) {
    const retentionDays = daysFor(record.tenantId);
    if (!Number.isFinite(retentionDays) || retentionDays <= 0) {
      remaining.push(record);
      continue;
    }
    const cutoff = now - retentionDays * 24 * 60 * 60 * 1000;
    const created = new Date(record.createdAt).getTime();
    if (Number.isNaN(created) || created >= cutoff) {
      remaining.push(record);
      continue;
    }
    removed += 1;
    try {
      await storage.delete(record.storageKey);
    } catch {
      // Metadata is still dropped; a later storage cleanup can remove orphans.
    }
  }
  return { removed, remaining };
}
