import { App as AntdApp, Select, Typography } from 'antd';
import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

import { useI18n } from '../i18n';
import { loadLocalRetention, saveLocalRetention } from '../localRetention';
import { UiButton, UiCard } from '../ui/antd';

interface CleanupResult {
  files: number;
  bytes: number;
  paths: string[];
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function LocalRetentionSettings() {
  const { t } = useI18n();
  const { message, modal } = AntdApp.useApp();
  const [days, setDays] = useState(() => loadLocalRetention().days);
  const [busy, setBusy] = useState(false);

  async function cleanup(): Promise<void> {
    setBusy(true);
    try {
      const result = await invoke<CleanupResult>('cleanup_local_artifacts', { days });
      message.success(
        t('settings.retention.done', {
          files: result.files,
          bytes: formatBytes(result.bytes),
        }),
      );
    } catch (cause) {
      message.error(t('settings.retention.failed', { message: String(cause) }));
    } finally {
      setBusy(false);
    }
  }

  function confirmCleanup(): void {
    modal.confirm({
      title: t('settings.retention.confirmTitle', { days }),
      content: t('settings.retention.confirmContent'),
      okText: t('settings.retention.start'),
      cancelText: t('common.cancel'),
      okButtonProps: { danger: true },
      onOk: cleanup,
    });
  }

  return (
    <UiCard className="local-retention-settings">
      <Typography.Title level={2}>{t('settings.retention.title')}</Typography.Title>
      <Typography.Paragraph type="secondary">
        {t('settings.retention.description')}
      </Typography.Paragraph>
      <div className="settings-inline-row">
        <label className="settings-inline-field">
          <span>{t('settings.retention.keepRecent')}</span>
          <Select
            value={days}
            style={{ width: 160 }}
            onChange={(value) => {
              setDays(value);
              saveLocalRetention(value);
            }}
            options={[7, 30, 90, 365].map((value) => ({
              value,
              label: t('settings.retention.days', { count: value }),
            }))}
          />
        </label>
        <UiButton type="button" className="secondary" loading={busy} onClick={confirmCleanup}>
          {t('settings.retention.cleanNow')}
        </UiButton>
      </div>
      <Typography.Paragraph type="secondary" className="hint">
        {t('settings.retention.hint')}
      </Typography.Paragraph>
    </UiCard>
  );
}
