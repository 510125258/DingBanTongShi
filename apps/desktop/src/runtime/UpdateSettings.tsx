import { Alert, Flex, Progress, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

import { UiButton, UiCard } from '../ui/antd';
import { t } from '../i18n';

interface UpdateProgress {
  downloaded: number;
  total?: number | null;
}

export function UpdateSettings() {
  const [version, setVersion] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen<UpdateProgress>('dingbantongshi-update-progress', (event) => {
      setProgress(event.payload);
    })
      .then((stop) => {
        unlisten = stop;
      })
      .catch(() => {
        // Update progress events are available in the packaged desktop app.
      });
    return () => unlisten?.();
  }, []);

  async function check(): Promise<void> {
    setChecking(true);
    setError('');
    setMessage('');
    setVersion(null);
    try {
      const next = await invoke<string | null>('check_update');
      setVersion(next);
      setMessage(
        next
          ? t('ui.runtime.updateSettings.newVersionFound', { next: next })
          : t('ui.runtime.updateSettings.thisIsAlreadyTheLatestVersion'),
      );
    } catch (cause) {
      setError(t('ui.runtime.updateSettings.failedToCheckForUpdates', { value: String(cause) }));
    } finally {
      setChecking(false);
    }
  }

  async function install(): Promise<void> {
    setInstalling(true);
    setProgress(null);
    setError('');
    setMessage(t('ui.runtime.updateSettings.downloadingUpdates'));
    try {
      const installed = await invoke<string | null>('download_and_install_update');
      if (!installed) {
        setMessage(t('ui.runtime.updateSettings.thereIsNoNewVersionToInstall'));
        return;
      }
      setMessage(
        t('ui.runtime.updateSettings.updateHasStartedInstallingTheAppMayClose', {
          installed: installed,
        }),
      );
    } catch (cause) {
      setError(t('ui.runtime.updateSettings.failedToInstallUpdate', { value: String(cause) }));
    } finally {
      setInstalling(false);
    }
  }

  const percent =
    progress?.total && progress.total > 0
      ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100))
      : undefined;

  return (
    <UiCard className="update-settings">
      <Flex align="center" justify="space-between" gap={12} className="card-head">
        <Typography.Title level={2}>
          {t('ui.runtime.updateSettings.versionUpdate')}
        </Typography.Title>
        <Tag color={version ? 'orange' : 'default'}>
          {version
            ? t('ui.runtime.updateSettings.canUpdateTo', { version: version })
            : t('ui.runtime.updateSettings.stableVersion')}
        </Tag>
      </Flex>
      <Typography.Paragraph type="secondary">
        {t('ui.runtime.updateSettings.checkTheUpdateServerForTheLatestVersion')}
      </Typography.Paragraph>
      {message ? <Alert type="info" showIcon title={message} /> : null}
      {error ? <Alert type="error" showIcon title={error} /> : null}
      {progress ? (
        <div style={{ margin: '12px 0' }}>
          <Progress
            percent={percent}
            status={installing ? 'active' : 'normal'}
            format={() =>
              percent !== undefined
                ? `${percent}%`
                : `${(progress.downloaded / 1024 / 1024).toFixed(1)} MB`
            }
          />
        </div>
      ) : null}
      <Flex gap={8} wrap>
        <UiButton
          type="button"
          className="secondary"
          loading={checking}
          disabled={installing}
          onClick={() => void check()}
        >
          {t('ui.runtime.updateSettings.checkForUpdates')}
        </UiButton>
        {version ? (
          <UiButton
            type="button"
            className="primary"
            loading={installing}
            disabled={checking}
            onClick={() => void install()}
          >
            {t('ui.runtime.updateSettings.downloadAndInstall')} {version}
          </UiButton>
        ) : null}
      </Flex>
      <Typography.Paragraph type="secondary" className="hint">
        {t('ui.runtime.updateSettings.theInstallerIsLaunchedByTheSystemAnd')}
      </Typography.Paragraph>
    </UiCard>
  );
}
