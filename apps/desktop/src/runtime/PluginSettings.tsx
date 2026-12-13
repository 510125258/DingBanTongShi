import { Alert, Empty, Modal, Space, Switch, Table, Tag, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

import { resolveCloudBaseUrl } from '../cloud/cloudClient';
import { UiButton, UiCard, UiInput, UiTextArea } from '../ui/antd';
import { t } from '../i18n';
import { fetchVerifiedPluginRevocations } from './marketplaceSync';
import {
  availableUpdates,
  fetchMarketplacePlugins,
  loadPluginPins,
  savePluginPins,
  type MarketplacePlugin,
} from './pluginMarketplace';

interface PluginInfo {
  id: string;
  name: string;
  version: string;
  profile: 'standard' | 'trusted';
  permissions: string[];
  verified: boolean;
  enabled: boolean;
  revoked?: boolean;
  revokedReason?: string | null;
  error?: string | null;
}

interface PluginRegistry {
  trustedKeys: Record<string, string>;
  plugins: PluginInfo[];
}

function pluginError(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export function PluginSettings() {
  const [registry, setRegistry] = useState<PluginRegistry>({ trustedKeys: {}, plugins: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [trustOpen, setTrustOpen] = useState(false);
  const [keyId, setKeyId] = useState('');
  const [publicKey, setPublicKey] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [marketplace, setMarketplace] = useState<MarketplacePlugin[]>([]);
  const [marketplaceBusy, setMarketplaceBusy] = useState(false);
  const [pins, setPins] = useState<Record<string, string>>(() => loadPluginPins());
  const [autoUpdate, setAutoUpdate] = useState(
    () => localStorage.getItem('dingbantongshi.plugin-auto-update.v1') === '1',
  );
  const autoRanRef = useRef(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setRegistry(await invoke<PluginRegistry>('plugin_list'));
    } catch (cause) {
      setError(pluginError(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMarketplace = useCallback(async () => {
    setMarketplaceBusy(true);
    try {
      setMarketplace(await fetchMarketplacePlugins(resolveCloudBaseUrl()));
    } catch {
      setMarketplace([]);
    } finally {
      setMarketplaceBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    void loadMarketplace();
  }, [refresh, loadMarketplace]);

  const updates = useMemo(
    () => availableUpdates(registry.plugins, marketplace, pins),
    [registry.plugins, marketplace, pins],
  );

  function updatePins(next: Record<string, string>): void {
    setPins(next);
    savePluginPins(next);
  }

  async function installListing(listing: MarketplacePlugin, upgrade: boolean): Promise<void> {
    setError('');
    setNotice('');
    const run = async (allowPermissions: boolean) =>
      invoke<{ requiresConfirmation?: boolean; addedPermissions?: string[] }>(
        'plugin_install_from_marketplace',
        {
          url: listing.package.downloadUrl,
          sha256: listing.package.sha256,
          upgrade,
          allowPermissions,
        },
      );
    try {
      const result = await run(false);
      if (result.requiresConfirmation) {
        Modal.confirm({
          title: t('settings.plugins.upgradeConfirmTitle'),
          content: t('settings.plugins.upgradePermissions', {
            permissions: (result.addedPermissions ?? []).join(', '),
          }),
          okText: t('settings.plugins.upgrade'),
          cancelText: t('common.cancel'),
          onOk: async () => {
            await run(true);
            setNotice(t('settings.plugins.marketplaceInstallSuccess', { name: listing.name }));
            await refresh();
            await loadMarketplace();
          },
        });
        return;
      }
      setNotice(t('settings.plugins.marketplaceInstallSuccess', { name: listing.name }));
      await refresh();
      await loadMarketplace();
    } catch (cause) {
      setError(pluginError(cause));
    }
  }

  async function runAutoUpdates(): Promise<void> {
    if (updates.length === 0) return;
    for (const update of updates) {
      try {
        const result = await invoke<{ requiresConfirmation?: boolean }>(
          'plugin_install_from_marketplace',
          {
            url: update.downloadUrl,
            sha256: update.sha256,
            upgrade: true,
            allowPermissions: false,
          },
        );
        if (result.requiresConfirmation) {
          setNotice(
            t('settings.plugins.marketplaceUpdateNeedsConfirmation', {
              name: update.name,
            }),
          );
          break;
        }
      } catch (cause) {
        setError(pluginError(cause));
        break;
      }
    }
    await refresh();
    await loadMarketplace();
  }

  function toggleAutoUpdate(value: boolean): void {
    setAutoUpdate(value);
    localStorage.setItem('dingbantongshi.plugin-auto-update.v1', value ? '1' : '0');
    if (value) void runAutoUpdates();
  }

  useEffect(() => {
    if (!autoUpdate || autoRanRef.current || updates.length === 0) return;
    autoRanRef.current = true;
    void runAutoUpdates();
    // The ref guards this session so a failed update does not loop.
  }, [autoUpdate, updates.length]);

  async function syncRevocations(): Promise<void> {
    setError('');
    setNotice('');
    setSyncBusy(true);
    try {
      const revocations = await fetchVerifiedPluginRevocations(resolveCloudBaseUrl());
      const result = await invoke<{ revoked?: string[] }>('plugin_apply_revocations', {
        revocationsJson: JSON.stringify(revocations),
      });
      setNotice(
        t('settings.plugins.revocationsSynced', {
          count: result.revoked?.length ?? 0,
        }),
      );
      await refresh();
    } catch (cause) {
      setError(pluginError(cause));
    } finally {
      setSyncBusy(false);
    }
  }

  async function installPlugin(): Promise<void> {
    setError('');
    setNotice('');
    try {
      const directory = await invoke<string | null>('pick_folder', {
        title: t('settings.plugins.installPlugin'),
      });
      if (!directory) return;
      await invoke('plugin_install', { directory });
      setNotice(t('settings.plugins.installSuccess'));
      await refresh();
    } catch (cause) {
      setError(pluginError(cause));
    }
  }

  async function saveTrustedKey(): Promise<void> {
    if (!keyId.trim() || !publicKey.trim()) {
      setError(t('settings.plugins.keyRequired'));
      return;
    }
    setKeyBusy(true);
    setError('');
    try {
      await invoke('plugin_trust_key', { keyId: keyId.trim(), publicKey: publicKey.trim() });
      setTrustOpen(false);
      setKeyId('');
      setPublicKey('');
      setNotice(t('settings.plugins.keySaved'));
      await refresh();
    } catch (cause) {
      setError(pluginError(cause));
    } finally {
      setKeyBusy(false);
    }
  }

  async function upgradePlugin(): Promise<void> {
    setError('');
    setNotice('');
    try {
      const directory = await invoke<string | null>('pick_folder', {
        title: t('settings.plugins.upgrade'),
      });
      if (!directory) return;
      const result = await invoke<{
        requiresConfirmation?: boolean;
        addedPermissions?: string[];
      }>('plugin_upgrade', { directory, allowPermissions: false });
      if (result.requiresConfirmation) {
        Modal.confirm({
          title: t('settings.plugins.upgradeConfirmTitle'),
          content: t('settings.plugins.upgradePermissions', {
            permissions: (result.addedPermissions ?? []).join(', '),
          }),
          okText: t('settings.plugins.upgrade'),
          cancelText: t('common.cancel'),
          onOk: async () => {
            await invoke('plugin_upgrade', { directory, allowPermissions: true });
            setNotice(t('settings.plugins.upgradeSuccess'));
            await refresh();
          },
        });
        return;
      }
      setNotice(t('settings.plugins.upgradeSuccess'));
      await refresh();
    } catch (cause) {
      setError(pluginError(cause));
    }
  }

  async function setEnabled(plugin: PluginInfo, enabled: boolean): Promise<void> {
    setError('');
    try {
      await invoke('plugin_set_enabled', { pluginId: plugin.id, enabled });
      setNotice(t('settings.plugins.pluginUpdated'));
      await refresh();
    } catch (cause) {
      setError(pluginError(cause));
    }
  }

  function togglePin(plugin: PluginInfo): void {
    const next = { ...pins };
    if (next[plugin.id]) {
      delete next[plugin.id];
    } else {
      next[plugin.id] = plugin.version;
    }
    updatePins(next);
  }

  async function uninstall(plugin: PluginInfo): Promise<void> {
    Modal.confirm({
      title: t('settings.plugins.uninstall'),
      content: t('settings.plugins.uninstallConfirm', { name: plugin.name }),
      okText: t('settings.plugins.uninstall'),
      cancelText: t('common.cancel'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await invoke('plugin_uninstall', { pluginId: plugin.id });
          setNotice(t('settings.plugins.uninstalled'));
          await refresh();
        } catch (cause) {
          setError(pluginError(cause));
        }
      },
    });
  }

  const installedById = new Map(registry.plugins.map((plugin) => [plugin.id, plugin]));
  const updateByPlugin = new Map(updates.map((update) => [update.pluginId, update]));

  return (
    <UiCard className="span-2">
      <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
        <div>
          <Typography.Title level={2}>{t('settings.plugins.title')}</Typography.Title>
          <Typography.Paragraph type="secondary">
            {t('settings.plugins.description')}
          </Typography.Paragraph>
        </div>

        {error ? <Alert type="error" showIcon title={error} /> : null}
        {notice ? <Alert type="success" showIcon title={notice} /> : null}

        <div className="settings-inline-row">
          <div className="settings-inline-field" style={{ flex: '1 1 320px' }}>
            <span>{t('settings.plugins.revocationSource')}</span>
            <div className="settings-inline-value">
              <Typography.Text code>{resolveCloudBaseUrl()}</Typography.Text>
              <Typography.Text type="secondary" className="settings-inline-hint">
                {t('settings.plugins.revocationFollowHint')}
              </Typography.Text>
            </div>
          </div>
          <UiButton
            type="button"
            className="secondary"
            disabled={syncBusy}
            onClick={() => void syncRevocations()}
          >
            {syncBusy
              ? t('settings.plugins.revocationSyncing')
              : t('settings.plugins.syncRevocations')}
          </UiButton>
          <div className="settings-inline-actions">
            <UiButton type="button" className="secondary" onClick={() => void refresh()}>
              {t('common.refresh')}
            </UiButton>
            <UiButton type="button" className="secondary" onClick={() => setTrustOpen(true)}>
              {t('settings.plugins.trustKey')}
            </UiButton>
            <UiButton type="button" className="primary" onClick={() => void installPlugin()}>
              {t('settings.plugins.installPlugin')}
            </UiButton>
          </div>
        </div>

        <div>
          <Typography.Title level={3} className="panel-block-title">
            {t('settings.plugins.trustedKeys')}
          </Typography.Title>
          <div>
            {Object.keys(registry.trustedKeys).length ? (
              Object.keys(registry.trustedKeys).map((id) => <Tag key={id}>{id}</Tag>)
            ) : (
              <Typography.Text type="secondary">{t('settings.plugins.noKeys')}</Typography.Text>
            )}
          </div>
        </div>

        <Typography.Title level={3} className="panel-block-title">
          {t('settings.plugins.installedPlugins')}
        </Typography.Title>
        {registry.plugins.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('settings.plugins.empty')} />
        ) : (
          <Table<PluginInfo>
            size="small"
            rowKey="id"
            loading={loading}
            pagination={false}
            dataSource={registry.plugins}
            columns={[
              {
                title: t('settings.plugins.name'),
                render: (_value, plugin) => (
                  <Space orientation="vertical" size={0}>
                    <Typography.Text strong>{plugin.name}</Typography.Text>
                    <Typography.Text type="secondary">
                      {plugin.id} · v{plugin.version}
                    </Typography.Text>
                  </Space>
                ),
              },
              {
                title: t('settings.plugins.profile'),
                width: 110,
                render: (_value, plugin) => (
                  <Tag color={plugin.profile === 'trusted' ? 'orange' : 'blue'}>
                    {plugin.profile}
                  </Tag>
                ),
              },
              {
                title: t('settings.plugins.permissions'),
                render: (_value, plugin) =>
                  plugin.permissions.length
                    ? plugin.permissions.map((permission) => (
                        <Tag key={permission}>{permission}</Tag>
                      ))
                    : '—',
              },
              {
                title: t('settings.plugins.verified'),
                width: 100,
                render: (_value, plugin) => (
                  <Tag color={plugin.verified ? 'green' : 'red'}>
                    {plugin.verified ? 'OK' : 'FAILED'}
                  </Tag>
                ),
              },
              {
                title: t('settings.plugins.status'),
                width: 110,
                render: (_value, plugin) => (
                  <Space orientation="vertical" size={0}>
                    <Tag color={plugin.revoked ? 'red' : plugin.enabled ? 'green' : 'default'}>
                      {plugin.revoked
                        ? t('settings.plugins.revoked')
                        : plugin.enabled
                          ? t('settings.plugins.enabled')
                          : t('settings.plugins.disabled')}
                    </Tag>
                    {plugin.revoked && plugin.revokedReason ? (
                      <Typography.Text type="danger" style={{ fontSize: 12 }}>
                        {plugin.revokedReason}
                      </Typography.Text>
                    ) : null}
                  </Space>
                ),
              },
              {
                title: t('settings.plugins.actions'),
                width: 260,
                render: (_value, plugin) => (
                  <Space size={6} wrap={false}>
                    {plugin.revoked ? null : (
                      <UiButton
                        type="button"
                        className="secondary small"
                        onClick={() => void setEnabled(plugin, !plugin.enabled)}
                      >
                        {plugin.enabled
                          ? t('settings.plugins.disable')
                          : t('settings.plugins.enable')}
                      </UiButton>
                    )}
                    <UiButton
                      type="button"
                      className="secondary small"
                      onClick={() => togglePin(plugin)}
                    >
                      {pins[plugin.id]
                        ? t('settings.plugins.unpinVersion')
                        : t('settings.plugins.pinVersion')}
                    </UiButton>
                    <UiButton
                      type="button"
                      className="secondary small"
                      onClick={() => void upgradePlugin()}
                    >
                      {t('settings.plugins.upgrade')}
                    </UiButton>
                    <UiButton
                      type="button"
                      className="danger small"
                      onClick={() => void uninstall(plugin)}
                    >
                      {t('settings.plugins.uninstall')}
                    </UiButton>
                  </Space>
                ),
              },
            ]}
          />
        )}

        <Typography.Title level={3} className="panel-block-title">
          {t('settings.plugins.marketplace')}
        </Typography.Title>
        <Space wrap size={12}>
          <Space size={6}>
            <Switch checked={autoUpdate} onChange={toggleAutoUpdate} />
            <Typography.Text>{t('settings.plugins.autoUpdate')}</Typography.Text>
          </Space>
          <UiButton
            type="button"
            className="secondary small"
            loading={marketplaceBusy}
            onClick={() => void loadMarketplace()}
          >
            {t('settings.plugins.refreshMarketplace')}
          </UiButton>
          {updates.length > 0 ? (
            <Tag color="orange">
              {t('settings.plugins.updatesAvailable', { count: updates.length })}
            </Tag>
          ) : null}
        </Space>
        <Typography.Paragraph type="secondary">
          {t('settings.plugins.marketplaceHint')}
        </Typography.Paragraph>
        <Table<MarketplacePlugin>
          size="small"
          rowKey="id"
          loading={marketplaceBusy}
          pagination={false}
          dataSource={marketplace}
          locale={{ emptyText: t('settings.plugins.marketplaceEmpty') }}
          columns={[
            {
              title: t('settings.plugins.name'),
              render: (_value, listing) => (
                <Space orientation="vertical" size={0}>
                  <Typography.Text strong>{listing.name}</Typography.Text>
                  <Typography.Text type="secondary">
                    {listing.pluginId} · v{listing.version}
                  </Typography.Text>
                </Space>
              ),
            },
            {
              title: t('settings.plugins.publisher'),
              width: 140,
              dataIndex: 'publisher',
            },
            {
              title: t('settings.plugins.state'),
              width: 140,
              render: (_value, listing) => {
                const installed = installedById.get(listing.pluginId);
                const update = updateByPlugin.get(listing.pluginId);
                if (!installed) return <Tag>{t('settings.plugins.notInstalled')}</Tag>;
                if (update?.toVersion === listing.version) {
                  return <Tag color="orange">{t('settings.plugins.updateAvailable')}</Tag>;
                }
                return (
                  <Tag color="green">
                    {t('settings.plugins.installedVersion', { version: installed.version })}
                  </Tag>
                );
              },
            },
            {
              title: t('settings.plugins.actions'),
              width: 120,
              render: (_value, listing) => {
                const installed = installedById.get(listing.pluginId);
                if (installed && pins[listing.pluginId]) {
                  return (
                    <Tag>
                      {t('settings.plugins.versionPinned', { version: pins[listing.pluginId] })}
                    </Tag>
                  );
                }
                return (
                  <UiButton
                    type="button"
                    className="secondary small"
                    onClick={() => void installListing(listing, Boolean(installed))}
                  >
                    {installed
                      ? t('settings.plugins.updateToVersion', { version: listing.version })
                      : t('settings.plugins.installFromMarketplace')}
                  </UiButton>
                );
              },
            },
          ]}
        />
      </Space>

      <Modal
        open={trustOpen}
        title={t('settings.plugins.trustKey')}
        onCancel={() => setTrustOpen(false)}
        onOk={() => void saveTrustedKey()}
        confirmLoading={keyBusy}
        okText={t('settings.plugins.saveKey')}
        cancelText={t('common.cancel')}
        destroyOnHidden
      >
        <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
          <Typography.Text type="secondary">{t('settings.plugins.trustKeyHint')}</Typography.Text>
          <UiInput
            value={keyId}
            onChange={(event) => setKeyId(event.target.value)}
            placeholder={t('settings.plugins.keyId')}
            aria-label={t('settings.plugins.keyId')}
          />
          <UiTextArea
            value={publicKey}
            onChange={(event) => setPublicKey(event.target.value)}
            placeholder={t('settings.plugins.publicKeyPlaceholder')}
            aria-label={t('settings.plugins.publicKey')}
            rows={8}
          />
        </Space>
      </Modal>
    </UiCard>
  );
}
