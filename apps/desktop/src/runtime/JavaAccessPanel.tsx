import { Alert, Flex, Space, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

import { UiButton, UiCard } from '../ui/antd';
import { t } from '../i18n';

interface JavaAccessStatus {
  enabled: boolean;
  propertiesFile: string;
  jabSwitch: string | null;
  bridgeDll: string | null;
  javaHome: string | null;
}

export function JavaAccessPanel() {
  const [status, setStatus] = useState<JavaAccessStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function refresh(): Promise<void> {
    setBusy(true);
    try {
      setStatus(await invoke<JavaAccessStatus>('get_java_access_status'));
      setError('');
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function enable(): Promise<void> {
    setBusy(true);
    try {
      setStatus(await invoke<JavaAccessStatus>('enable_java_access_bridge'));
      setError('');
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  return (
    <UiCard className="java-access-panel">
      <Flex align="center" justify="space-between" gap={12} className="card-head">
        <div>
          <Typography.Title level={4}>{t('settings.javaAccess.title')}</Typography.Title>
          <span className="muted">{t('settings.javaAccess.hint')}</span>
        </div>
        <Space>
          <UiButton
            type="button"
            className="secondary small"
            loading={busy}
            onClick={() => void refresh()}
          >
            {t('common.refresh')}
          </UiButton>
          <UiButton
            type="button"
            className="primary small"
            loading={busy}
            disabled={!status?.jabSwitch}
            onClick={() => void enable()}
          >
            {t('settings.javaAccess.enable')}
          </UiButton>
        </Space>
      </Flex>
      {error ? <Alert type="error" showIcon title={error} /> : null}
      {status ? (
        <Space orientation="vertical" size={4} style={{ width: '100%' }}>
          <Space wrap size={12}>
            <Tag color={status.enabled ? 'green' : 'default'}>
              {status.enabled
                ? t('settings.javaAccess.enabled')
                : t('settings.javaAccess.disabled')}
            </Tag>
            <Typography.Text type="secondary">
              {t('settings.javaAccess.properties')}：{status.propertiesFile}
            </Typography.Text>
          </Space>
          <Typography.Text type="secondary">
            jabswitch：{status.jabSwitch ?? t('settings.javaAccess.notFound')}
          </Typography.Text>
          <Typography.Text type="secondary">
            bridge DLL：{status.bridgeDll ?? t('settings.javaAccess.notFound')}
          </Typography.Text>
          <Typography.Text type="secondary">
            JAVA_HOME：{status.javaHome ?? t('settings.javaAccess.notConfigured')}
          </Typography.Text>
          {status.enabled && !status.bridgeDll ? (
            <Alert type="warning" showIcon title={t('settings.javaAccess.missingDll')} />
          ) : null}
          <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
            {t('settings.javaAccess.verificationHint')}
          </Typography.Paragraph>
        </Space>
      ) : null}
    </UiCard>
  );
}
