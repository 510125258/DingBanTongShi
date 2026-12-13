import { App as AntdApp, Alert, Modal, Space, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

import {
  applyLocalBackup,
  buildLocalBackup,
  parseLocalBackup,
  summarizeBackup,
  type LocalBackupPackage,
} from '../localBackup';
import { UiButton, UiCard } from '../ui/antd';
import { t } from '../i18n';

interface PendingImport {
  pkg: LocalBackupPackage;
  path: string;
}

export function LocalBackupSettings() {
  const { message } = AntdApp.useApp();
  const [pending, setPending] = useState<PendingImport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const summary = useMemo(() => summarizeBackup(buildLocalBackup(localStorage)), []);

  async function exportBackup(): Promise<void> {
    setBusy(true);
    setError('');
    try {
      const backup = buildLocalBackup(localStorage);
      const date = new Date().toISOString().slice(0, 10);
      const file = await invoke<string | null>('save_json_file', {
        defaultName: `dingbantongshi-backup-${date}.dingbantongshi.json`,
        text: JSON.stringify(backup, null, 2),
        title: t('ui.runtime.localBackupSettings.exportDingBanTongShiLocalBackup'),
      });
      if (file) {
        message.success(t('ui.runtime.localBackupSettings.localBackupExportedTo', { file: file }));
      }
    } catch (cause) {
      setError(t('ui.runtime.localBackupSettings.failedToExportBackup', { value: String(cause) }));
    } finally {
      setBusy(false);
    }
  }

  async function startImport(): Promise<void> {
    setError('');
    try {
      const file = await invoke<{ path: string; text: string } | null>('open_json_file', {
        title: t('ui.runtime.localBackupSettings.importDingBanTongShiLocalBackup'),
      });
      if (!file) {
        return;
      }
      const pkg = parseLocalBackup(file.text);
      setPending({ pkg, path: file.path });
    } catch (cause) {
      setError(t('ui.runtime.localBackupSettings.failedToImportBackup', { value: String(cause) }));
    }
  }

  function confirmImport(): void {
    if (!pending) {
      return;
    }
    try {
      const restored = applyLocalBackup(pending.pkg, localStorage);
      setPending(null);
      message.success(
        t('ui.runtime.localBackupSettings.restoredLocalDataItemsReloading', { restored: restored }),
      );
      window.setTimeout(() => window.location.reload(), 400);
    } catch (cause) {
      setError(t('ui.runtime.localBackupSettings.failedToRestoreBackup', { value: String(cause) }));
    }
  }

  const pendingSummary = pending ? summarizeBackup(pending.pkg) : null;

  return (
    <UiCard className="local-backup-settings">
      <Typography.Title level={2}>
        {t('ui.runtime.localBackupSettings.localDataBackup')}
      </Typography.Title>
      <Typography.Paragraph type="secondary">
        {t('ui.runtime.localBackupSettings.backUpLocalTasksDraftsRunLogsElement')}
      </Typography.Paragraph>
      <Typography.Paragraph type="secondary">
        {t('ui.runtime.localBackupSettings.currentData')}
        {summary.tasks} {t('ui.runtime.localBackupSettings.tasks')} {summary.drafts}{' '}
        {t('ui.runtime.localBackupSettings.drafts')} {summary.elements}{' '}
        {t('ui.runtime.localBackupSettings.elements')}
      </Typography.Paragraph>
      {error ? <Alert type="error" showIcon title={error} /> : null}
      <Space wrap>
        <UiButton
          type="button"
          className="secondary small"
          disabled={busy}
          onClick={() => void exportBackup()}
        >
          {t('ui.runtime.localBackupSettings.exportLocalBackup')}
        </UiButton>
        <UiButton type="button" className="secondary small" onClick={() => void startImport()}>
          {t('ui.runtime.localBackupSettings.importLocalBackup')}
        </UiButton>
      </Space>
      <Typography.Paragraph type="secondary" className="hint">
        {t('ui.runtime.localBackupSettings.theBackupFileContainsLocalRuntimeDataAnd')}
      </Typography.Paragraph>

      <Modal
        open={pending !== null}
        width={520}
        title={t('ui.runtime.localBackupSettings.restoreLocalBackup')}
        okText={t('ui.runtime.localBackupSettings.overwriteAndRestore')}
        cancelText={t('ui.runtime.localBackupSettings.cancel')}
        okButtonProps={{ danger: true }}
        onOk={confirmImport}
        onCancel={() => setPending(null)}
        destroyOnHidden
      >
        {pending && pendingSummary ? (
          <>
            <Typography.Paragraph type="secondary">
              {t('ui.runtime.localBackupSettings.source')}
              {pending.path}
            </Typography.Paragraph>
            <Typography.Paragraph>
              {t('ui.runtime.localBackupSettings.willRestore')}
              <br />
              {t('ui.runtime.localBackupSettings.task')} {pendingSummary.tasks}{' '}
              {t('ui.runtime.localBackupSettings.items')}
              <br />
              {t('ui.runtime.localBackupSettings.draft')} {pendingSummary.drafts}{' '}
              {t('ui.runtime.localBackupSettings.items')}
              <br />
              {t('ui.runtime.localBackupSettings.element')} {pendingSummary.elements}{' '}
              {t('ui.runtime.localBackupSettings.items')}
              <br />
              {t('ui.runtime.localBackupSettings.asWellAsBrowserWindowUnattendedAndFailure')}
            </Typography.Paragraph>
            <Alert
              type="warning"
              showIcon
              title={t(
                'ui.runtime.localBackupSettings.importingWillOverwriteTheCurrentLocalDataAnd',
              )}
            />
          </>
        ) : null}
      </Modal>
    </UiCard>
  );
}
