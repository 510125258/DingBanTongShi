import { Alert, Flex, Modal, Space, Table, Tag, Typography } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

import { resolveCloudBaseUrl } from '../cloud/cloudClient';
import { t } from '../i18n';
import { UiButton, UiCard } from '../ui/antd';
import {
  verifyConnectorPublisherSignature,
  type ConnectorPublisherSignature,
} from './marketplaceSync';
import { installedConnectorState, type InstalledConnector } from './connectorMarketplace';

interface MarketplacePlugin {
  id: string;
  pluginId: string;
  name: string;
  version: string;
  description: string;
  manifest: { permissions?: string[] };
  package: { downloadUrl: string };
  publisher: string;
}

interface MarketplaceConnector {
  id: string;
  kind: 'connector' | 'template';
  connectorId: string;
  name: string;
  version: string;
  description: string;
  manifest: Record<string, unknown>;
  tags: string[];
  publisher: string;
  publisherSignature: ConnectorPublisherSignature | null;
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export function MarketplaceSettings() {
  const [baseUrl] = useState(() => resolveCloudBaseUrl());
  const [plugins, setPlugins] = useState<MarketplacePlugin[]>([]);
  const [connectors, setConnectors] = useState<MarketplaceConnector[]>([]);
  const [installedConnectors, setInstalledConnectors] = useState<InstalledConnector[]>([]);
  const [contentPublicKey, setContentPublicKey] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const base = baseUrl.trim().replace(/\/+$/, '');
      const [pluginResponse, connectorResponse, templateResponse, metaResponse] = await Promise.all(
        [
          fetch(`${base}/v1/marketplace/plugins`),
          fetch(`${base}/v1/marketplace/connectors`),
          fetch(`${base}/v1/marketplace/connector-templates`),
          fetch(`${base}/v1/meta/keys`),
        ],
      );
      if (!pluginResponse.ok || !connectorResponse.ok || !templateResponse.ok) {
        throw new Error(`marketplace returned ${pluginResponse.status}`);
      }
      const [pluginList, connectorList, templateList] = (await Promise.all([
        pluginResponse.json(),
        connectorResponse.json(),
        templateResponse.json(),
      ])) as [MarketplacePlugin[], MarketplaceConnector[], MarketplaceConnector[]];
      const meta = (await metaResponse.json().catch(() => ({}))) as {
        contentPublicKey?: string;
      };
      setPlugins(pluginList);
      setConnectors([...connectorList, ...templateList]);
      setContentPublicKey(meta.contentPublicKey ?? '');
      setInstalledConnectors(await invoke<InstalledConnector[]>('connector_catalog'));
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoading(false);
    }
  }, [baseUrl]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function installConnector(connector: MarketplaceConnector): Promise<void> {
    setError('');
    setNotice('');
    try {
      if (!connector.publisherSignature) throw new Error(t('settings.marketplace.unsigned'));
      const trustedKey =
        connector.publisherSignature.keyId === 'dingbantongshi-marketplace'
          ? contentPublicKey
          : undefined;
      await verifyConnectorPublisherSignature(
        connector.manifest,
        connector.publisherSignature,
        trustedKey || undefined,
      );
      await invoke('connector_install', {
        connectorJson: JSON.stringify({
          manifest: connector.manifest,
          publisher: connector.publisherSignature,
        }),
      });
      setNotice(t('settings.marketplace.installed', { name: connector.name }));
      setInstalledConnectors(await invoke<InstalledConnector[]>('connector_catalog'));
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  function uninstallConnector(connector: InstalledConnector): void {
    Modal.confirm({
      title: t('settings.marketplace.uninstallConnector'),
      content: t('settings.marketplace.uninstallConnectorConfirm', { name: connector.name }),
      okText: t('settings.marketplace.uninstallConnector'),
      cancelText: t('common.cancel'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await invoke('connector_uninstall', { connectorId: connector.id });
          setNotice(t('settings.marketplace.connectorUninstalled', { name: connector.name }));
          setInstalledConnectors(await invoke<InstalledConnector[]>('connector_catalog'));
        } catch (cause) {
          setError(errorText(cause));
        }
      },
    });
  }

  return (
    <UiCard className="span-2">
      <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
        <Flex align="flex-start" justify="space-between" gap={12} wrap>
          <div>
            <Typography.Title level={2}>{t('settings.marketplace.title')}</Typography.Title>
            <Typography.Paragraph type="secondary">
              {t('settings.marketplace.description')}
            </Typography.Paragraph>
          </div>
          <UiButton type="button" className="secondary" onClick={() => void refresh()}>
            {t('common.refresh')}
          </UiButton>
        </Flex>

        {error ? <Alert type="error" showIcon title={error} /> : null}
        {notice ? <Alert type="success" showIcon title={notice} /> : null}

        <Typography.Title level={3} className="panel-block-title">
          {t('settings.marketplace.plugins')}
        </Typography.Title>
        <Table<MarketplacePlugin>
          size="small"
          rowKey="id"
          loading={loading}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          dataSource={plugins}
          locale={{ emptyText: t('settings.marketplace.noPlugins') }}
          columns={[
            {
              title: t('settings.marketplace.name'),
              render: (_value, plugin) => (
                <Space orientation="vertical" size={0}>
                  <Typography.Text strong>{plugin.name}</Typography.Text>
                  <Typography.Text type="secondary">
                    {plugin.pluginId} · v{plugin.version}
                  </Typography.Text>
                </Space>
              ),
            },
            {
              title: t('settings.marketplace.publisher'),
              width: 140,
              render: (_value, plugin) => plugin.publisher,
            },
            {
              title: t('settings.marketplace.permissions'),
              render: (_value, plugin) => (
                <>
                  {(plugin.manifest.permissions ?? []).map((permission) => (
                    <Tag key={permission}>{permission}</Tag>
                  ))}
                </>
              ),
            },
            {
              title: t('settings.marketplace.actions'),
              width: 120,
              render: (_value, plugin) => (
                <UiButton
                  type="button"
                  className="secondary small"
                  onClick={() => window.open(plugin.package.downloadUrl, '_blank')}
                >
                  {t('settings.marketplace.download')}
                </UiButton>
              ),
            },
          ]}
        />

        <Typography.Title level={3} className="panel-block-title">
          {t('settings.marketplace.connectors')}
        </Typography.Title>
        <Table<MarketplaceConnector>
          size="small"
          rowKey="id"
          loading={loading}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          dataSource={connectors}
          locale={{ emptyText: t('settings.marketplace.noConnectors') }}
          columns={[
            {
              title: t('settings.marketplace.name'),
              render: (_value, connector) => (
                <Space orientation="vertical" size={0}>
                  <Typography.Text strong>{connector.name}</Typography.Text>
                  <Typography.Text type="secondary">
                    {connector.connectorId} · v{connector.version}
                  </Typography.Text>
                </Space>
              ),
            },
            {
              title: t('settings.marketplace.kind'),
              width: 90,
              render: (_value, connector) => (
                <Tag color={connector.kind === 'template' ? 'blue' : 'green'}>
                  {connector.kind === 'template'
                    ? t('settings.marketplace.template')
                    : t('settings.marketplace.connector')}
                </Tag>
              ),
            },
            {
              title: t('settings.marketplace.tags'),
              render: (_value, connector) => connector.tags.join(' · ') || '—',
            },
            {
              title: t('settings.marketplace.publisher'),
              width: 180,
              render: (_value, connector) => (
                <Space orientation="vertical" size={0}>
                  <span>{connector.publisher}</span>
                  <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                    {connector.publisherSignature?.keyId ?? '—'}
                  </Typography.Text>
                </Space>
              ),
            },
            {
              title: t('settings.marketplace.state'),
              width: 150,
              render: (_value, connector) => {
                const state = installedConnectorState(
                  connector.connectorId,
                  connector.version,
                  installedConnectors,
                );
                if (state.state === 'not-installed') {
                  return <Tag>{t('settings.marketplace.notInstalled')}</Tag>;
                }
                if (state.state === 'update') {
                  return <Tag color="orange">{t('settings.marketplace.updateAvailable')}</Tag>;
                }
                return (
                  <Tag color="green">
                    {t('settings.marketplace.installedVersion', {
                      version: state.installedVersion,
                    })}
                  </Tag>
                );
              },
            },
            {
              title: t('settings.marketplace.actions'),
              width: 120,
              render: (_value, connector) => {
                const state = installedConnectorState(
                  connector.connectorId,
                  connector.version,
                  installedConnectors,
                );
                return (
                  <UiButton
                    type="button"
                    className="primary small"
                    onClick={() => void installConnector(connector)}
                  >
                    {state.state === 'update'
                      ? t('settings.marketplace.update')
                      : state.state === 'installed'
                        ? t('settings.marketplace.reinstall')
                        : t('settings.marketplace.install')}
                  </UiButton>
                );
              },
            },
          ]}
        />

        <Typography.Title level={3} className="panel-block-title">
          {t('settings.marketplace.installedConnectors')}
        </Typography.Title>
        <Table<InstalledConnector>
          size="small"
          rowKey="id"
          dataSource={installedConnectors}
          locale={{ emptyText: t('settings.marketplace.noInstalledConnectors') }}
          pagination={false}
          columns={[
            {
              title: t('settings.marketplace.name'),
              render: (_value, connector) => (
                <Space orientation="vertical" size={0}>
                  <Typography.Text strong>{connector.name}</Typography.Text>
                  <Typography.Text type="secondary">
                    {connector.id}
                    {connector.version ? ` · v${connector.version}` : ''}
                  </Typography.Text>
                </Space>
              ),
            },
            {
              title: t('settings.marketplace.operations'),
              render: (_value, connector) =>
                connector.operations.length
                  ? connector.operations
                      .slice(0, 8)
                      .map((operation) => (
                        <Tag key={operation.id}>{operation.method || operation.id}</Tag>
                      ))
                  : '—',
            },
            {
              title: t('settings.marketplace.actions'),
              width: 120,
              render: (_value, connector) => (
                <UiButton
                  type="button"
                  className="danger small"
                  onClick={() => uninstallConnector(connector)}
                >
                  {t('settings.marketplace.uninstallConnector')}
                </UiButton>
              ),
            },
          ]}
        />
      </Space>
    </UiCard>
  );
}
