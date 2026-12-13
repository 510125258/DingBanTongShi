import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  availableUpdates,
  compareVersions,
  loadPluginPins,
  savePluginPins,
  type MarketplacePlugin,
} from './pluginMarketplace';

class FakeStorage {
  values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

function listing(pluginId: string, version: string): MarketplacePlugin {
  return {
    id: `${pluginId}-${version}`,
    pluginId,
    name: pluginId,
    version,
    description: '',
    package: {
      downloadUrl: `https://market.example/${pluginId}-${version}.zip`,
      sha256: 'a'.repeat(64),
    },
    publisher: 'DingBanTongShi',
    priceCents: 0,
    downloads: 0,
    approvedAt: null,
  };
}

describe('plugin marketplace updates', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', new FakeStorage());
  });

  it('compares semantic versions', () => {
    expect(compareVersions('1.2.0', '1.10.0')).toBeLessThan(0);
    expect(compareVersions('v2.0.0', '2.0.0')).toBe(0);
    expect(compareVersions('1.0.1', '1.0.0')).toBeGreaterThan(0);
  });

  it('picks the newest approved version per plugin', () => {
    const updates = availableUpdates(
      [{ id: 'orders', name: '订单插件', version: '1.0.0' }],
      [listing('orders', '1.1.0'), listing('orders', '1.2.0'), listing('other', '9.0.0')],
    );
    expect(updates).toEqual([
      expect.objectContaining({
        pluginId: 'orders',
        fromVersion: '1.0.0',
        toVersion: '1.2.0',
      }),
    ]);
  });

  it('skips pinned plugins and up-to-date versions', () => {
    expect(
      availableUpdates(
        [
          { id: 'orders', name: '订单插件', version: '1.0.0' },
          { id: 'mail', name: '邮件插件', version: '2.0.0' },
        ],
        [listing('orders', '1.2.0'), listing('mail', '2.0.0')],
        { orders: '1.0.0' },
      ),
    ).toEqual([]);
  });

  it('persists version pins', () => {
    savePluginPins({ orders: '1.0.0' });
    expect(loadPluginPins()).toEqual({ orders: '1.0.0' });
  });
});
