export interface ReleaseCandidate {
  id: string;
  version: number;
  rolloutPercent: number;
}

export interface ActiveReleaseSet<T extends ReleaseCandidate> {
  stable: T | null;
  canary: T | null;
  rolloutPercent: number;
}

/** Stable bucket for a run id, in the range 0–99. */
export function canaryBucket(seed: string): number {
  let hash = 0;
  for (const character of seed) hash = (hash * 31 + character.charCodeAt(0)) | 0;
  return Math.abs(hash) % 100;
}

/**
 * Pick the release for one run. A canary only wins when the run falls inside
 * its rollout percentage; a canary without a stable release is always used.
 */
export function chooseRelease<T extends ReleaseCandidate>(
  active: ActiveReleaseSet<T>,
  runId: string,
): { release: T; canary: boolean } | null {
  if (!active.stable && !active.canary) return null;
  if (!active.canary) return active.stable ? { release: active.stable, canary: false } : null;
  if (!active.stable) return { release: active.canary, canary: true };
  const percent = Math.max(0, Math.min(100, Math.floor(active.rolloutPercent)));
  return canaryBucket(runId) < percent
    ? { release: active.canary, canary: true }
    : { release: active.stable, canary: false };
}
