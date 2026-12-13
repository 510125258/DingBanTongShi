import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

interface StrategyEntry {
  success: number;
  failure: number;
  lastSuccess: number;
}

const MAX_ENTRIES = 1000;
let cache: Record<string, StrategyEntry> | null = null;

function statsPath(): string {
  if (process.env.DINGBANTONGSHI_SELECTOR_STATS?.trim()) {
    return process.env.DINGBANTONGSHI_SELECTOR_STATS.trim();
  }
  const base = process.env.LOCALAPPDATA?.trim();
  return join(base || '.', 'DingBanTongShi', 'selector-stats.json');
}

function load(): Record<string, StrategyEntry> {
  if (cache) return cache;
  cache = {};
  try {
    const text = readFileSync(statsPath(), 'utf8');
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      cache = parsed as Record<string, StrategyEntry>;
    }
  } catch {
    // Missing or unreadable stats are treated as empty; execution continues.
  }
  return cache;
}

function persist(): void {
  if (!cache) return;
  try {
    const file = statsPath();
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(cache), 'utf8');
  } catch {
    // Statistics are an optimization; never fail an action because of them.
  }
}

function key(target: string, strategy: string): string {
  return `${target.trim()}\u0000${strategy.trim()}`;
}

function score(entry: StrategyEntry | undefined): number {
  if (!entry || entry.success + entry.failure === 0) {
    return -1;
  }
  return entry.success / (entry.success + entry.failure);
}

function trim(): void {
  const entries = Object.entries(load());
  if (entries.length <= MAX_ENTRIES) return;
  entries
    .sort(([, left], [, right]) => left.lastSuccess - right.lastSuccess)
    .slice(MAX_ENTRIES)
    .forEach(([entryKey]) => delete cache?.[entryKey]);
}

export function recordStrategy(target: string, strategy: string, success: boolean): void {
  const data = load();
  const entryKey = key(target, strategy);
  const entry = data[entryKey] ?? { success: 0, failure: 0, lastSuccess: 0 };
  if (success) {
    entry.success += 1;
    const latest = Object.values(data).reduce(
      (current, item) => Math.max(current, item.lastSuccess),
      0,
    );
    entry.lastSuccess = Math.max(Date.now(), latest + 1);
  } else {
    entry.failure += 1;
  }
  data[entryKey] = entry;
  trim();
  persist();
}

/** Stable sort: proven strategies first, unknown strategies keep their authored order. */
export function rankStrategies(target: string, strategies: string[]): string[] {
  if (strategies.length <= 1) return [...strategies];
  const data = load();
  return strategies
    .map((strategy, index) => ({
      strategy,
      index,
      entry: data[key(target, strategy)],
    }))
    .sort((left, right) => {
      const delta = score(right.entry) - score(left.entry);
      if (Math.abs(delta) > 1e-9) return delta;
      const recent = (right.entry?.lastSuccess ?? 0) - (left.entry?.lastSuccess ?? 0);
      if (recent !== 0) return recent;
      return left.index - right.index;
    })
    .map((item) => item.strategy);
}

export function selectorStatsFile(): string {
  return statsPath();
}

export function __resetSelectorStatsCacheForTests(): void {
  cache = null;
}

export function __selectorStatsLoadedForTests(): boolean {
  return existsSync(statsPath());
}
