export interface SelectorStat {
  target: string;
  strategy: string;
  success: number;
  failure: number;
  lastSuccess: number;
  successRate: number;
}

export interface SelectorHealth {
  file: string;
  exists: boolean;
  entries: SelectorStat[];
}

export interface SelectorRisk {
  target: string;
  strategy: string;
  success: number;
  failure: number;
  attempts: number;
  successRate: number;
}

export interface SelectorHealthOptions {
  /** Needs enough attempts before a target is considered risky. */
  minAttempts?: number;
  /** Success rate below this is a hotspot. */
  minSuccessRate?: number;
}

interface StepLike {
  type: string;
  params?: Record<string, unknown>;
}

/** Browser nodes whose target is recorded in the local selector health file. */
export function collectBrowserSelectorTargets(steps: StepLike[]): string[] {
  const targets = new Set<string>();
  for (const step of steps) {
    if (!step.type.startsWith('browser.')) continue;
    const target = step.params?.target;
    if (typeof target === 'string' && target.trim()) {
      targets.add(target.trim());
    }
  }
  return [...targets];
}

/**
 * Flags targets whose recent browser locator success rate is below budget.
 * Statistics are only recorded for multi-strategy targets, so single-strategy
 * targets simply have no entry and are not flagged.
 */
export function assessSelectorRisks(
  targets: string[],
  entries: SelectorStat[],
  options: SelectorHealthOptions = {},
): SelectorRisk[] {
  const minAttempts = Math.max(1, options.minAttempts ?? 3);
  const minSuccessRate = Math.min(1, Math.max(0, options.minSuccessRate ?? 0.6));
  const wanted = new Set(targets);
  return entries
    .filter((entry) => wanted.has(entry.target))
    .map((entry) => ({
      target: entry.target,
      strategy: entry.strategy,
      success: entry.success,
      failure: entry.failure,
      attempts: entry.success + entry.failure,
      successRate: entry.successRate,
    }))
    .filter((entry) => entry.attempts >= minAttempts && entry.successRate < minSuccessRate)
    .sort((left, right) => left.successRate - right.successRate || right.attempts - left.attempts);
}
