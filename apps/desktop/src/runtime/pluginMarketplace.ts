export interface MarketplacePlugin {
  id: string;
  pluginId: string;
  name: string;
  version: string;
  description: string;
  package: { downloadUrl: string; sha256: string };
  publisher: string;
  priceCents: number;
  downloads: number;
  approvedAt: string | null;
}

export interface InstalledPluginLike {
  id: string;
  name: string;
  version: string;
}

export interface PluginUpdate {
  pluginId: string;
  name: string;
  fromVersion: string;
  toVersion: string;
  downloadUrl: string;
  sha256: string;
}

const PINS_KEY = 'dingbantongshi.plugin-pins.v1';

export function compareVersions(left: string, right: string): number {
  const parse = (value: string): number[] =>
    value
      .replace(/^v/i, '')
      .split(/[.+-]/)
      .map((part) => Number.parseInt(part, 10))
      .map((part) => (Number.isFinite(part) ? part : 0));
  const a = parse(left);
  const b = parse(right);
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const delta = (a[index] ?? 0) - (b[index] ?? 0);
    if (delta !== 0) return delta;
  }
  return 0;
}

export async function fetchMarketplacePlugins(baseUrl: string): Promise<MarketplacePlugin[]> {
  const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/v1/marketplace/plugins`);
  if (!response.ok) {
    throw new Error(`marketplace request failed: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as unknown;
  return Array.isArray(payload) ? (payload as MarketplacePlugin[]) : [];
}

/** Returns the newest approved version for each installed plugin that is newer than local. */
export function availableUpdates(
  installed: InstalledPluginLike[],
  listings: MarketplacePlugin[],
  pinned: Record<string, string> = {},
): PluginUpdate[] {
  const latest = new Map<string, MarketplacePlugin>();
  for (const listing of listings) {
    if (!listing.package?.downloadUrl || !listing.package?.sha256) continue;
    const current = latest.get(listing.pluginId);
    if (!current || compareVersions(listing.version, current.version) > 0) {
      latest.set(listing.pluginId, listing);
    }
  }
  const updates: PluginUpdate[] = [];
  for (const plugin of installed) {
    const target = latest.get(plugin.id);
    if (!target || compareVersions(target.version, plugin.version) <= 0) continue;
    if (pinned[plugin.id] === plugin.version) continue;
    updates.push({
      pluginId: plugin.id,
      name: target.name || plugin.name,
      fromVersion: plugin.version,
      toVersion: target.version,
      downloadUrl: target.package.downloadUrl,
      sha256: target.package.sha256,
    });
  }
  return updates.sort((left, right) => left.name.localeCompare(right.name));
}

export function loadPluginPins(): Record<string, string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(PINS_KEY) ?? '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        (entry): entry is [string, string] =>
          typeof entry[1] === 'string' && entry[1].trim().length > 0,
      ),
    );
  } catch {
    return {};
  }
}

export function savePluginPins(pins: Record<string, string>): void {
  localStorage.setItem(PINS_KEY, JSON.stringify(pins));
}
