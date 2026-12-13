import { describe, expect, it } from 'vitest';

import { canaryBucket, chooseRelease } from './releaseExecution';

const stable = { id: 'release-stable', version: 1, rolloutPercent: 100 };
const canary = { id: 'release-canary', version: 2, rolloutPercent: 10 };

describe('release execution', () => {
  it('uses the stable release when no canary is active', () => {
    expect(chooseRelease({ stable, canary: null, rolloutPercent: 0 }, 'run-1')).toEqual({
      release: stable,
      canary: false,
    });
  });

  it('returns null when neither release is active', () => {
    expect(chooseRelease({ stable: null, canary: null, rolloutPercent: 0 }, 'run-1')).toBeNull();
  });

  it('uses the canary only inside its rollout percentage', () => {
    expect(chooseRelease({ stable, canary, rolloutPercent: 100 }, 'run-1')?.release.id).toBe(
      canary.id,
    );
    expect(chooseRelease({ stable, canary, rolloutPercent: 0 }, 'run-1')?.release.id).toBe(
      stable.id,
    );
  });

  it('uses a canary without a stable release', () => {
    expect(chooseRelease({ stable: null, canary, rolloutPercent: 10 }, 'run-1')).toEqual({
      release: canary,
      canary: true,
    });
  });

  it('puts run ids into a deterministic 0-99 bucket', () => {
    expect(canaryBucket('run-1')).toBe(canaryBucket('run-1'));
    expect(canaryBucket('run-1')).toBeGreaterThanOrEqual(0);
    expect(canaryBucket('run-1')).toBeLessThan(100);
  });
});
