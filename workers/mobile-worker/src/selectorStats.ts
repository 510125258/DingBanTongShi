import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

interface StrategyEntry {
  success: number;
  failure: number;
  lastSuccess: number;
}

const MAX_ENTRIES = 1000;
let cache: Record<string, StrategyEntry> | null = null;

function statsPath(): string {
  if (process.env.DINGBANTONGSHI_MOBILE_SELECTOR_STATS?.trim()) {
    return process.env.DINGBANTONGSHI_MOBILE_SELECTOR_STATS.trim();
  }
  const base = process.env.LOCALAPPDATA?.trim();
  return join(base || '.', 'DingBanTongShi', 'mobile-selector-stats.json');
}

function load(): Record<string, StrategyEntry> {
  if (cache) return cache;
  cache = {};
  try {
    const parsed = JSON.parse(readFileSync(statsPath(), 'utf8')) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      cache = parsed as Record<string, StrategyEntry>;
    }
  } catch {
    // Missing statistics are treated as empty.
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
    // Ranking is an optimization; actions must keep working without it.
  }
}

function key(target: string, strategy: string): string {
  return `${target.trim()}\u0000${strategy.trim()}`;
}

function score(entry: StrategyEntry | undefined): number {
  if (!entry || entry.success + entry.failure === 0) return -1;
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

export function recordMobileStrategy(target: string, strategy: string, success: boolean): void {
  const data = load();
  const entryKey = key(target, strategy);
  const entry = data[entryKey] ?? { success: 0, failure: 0, lastSuccess: 0 };
  if (success) {
    entry.success += 1;
    entry.lastSuccess = Date.now();
  } else {
    entry.failure += 1;
  }
  data[entryKey] = entry;
  trim();
  persist();
}

export function rankMobileStrategies(target: string, strategies: string[]): string[] {
  if (strategies.length <= 1) return [...strategies];
  const data = load();
  return strategies
    .map((strategy, index) => ({ strategy, index, entry: data[key(target, strategy)] }))
    .sort((left, right) => {
      const delta = score(right.entry) - score(left.entry);
      if (Math.abs(delta) > 1e-9) return delta;
      const recent = (right.entry?.lastSuccess ?? 0) - (left.entry?.lastSuccess ?? 0);
      if (recent !== 0) return recent;
      return left.index - right.index;
    })
    .map((item) => item.strategy);
}

export function mobileSelectorStatsFile(): string {
  return statsPath();
}

export function __resetMobileSelectorStatsCacheForTests(): void {
  cache = null;
}
