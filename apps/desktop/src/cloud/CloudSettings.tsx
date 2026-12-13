import { Alert, Descriptions, Flex, Form, Space, Tag, Typography } from 'antd';
import { UiButton, UiCard, UiInput } from '../ui/antd';
import { useEffect, useState } from 'react';

import { useRuntime } from '../runtime/RuntimeContext';
import {
  activateCloud,
  clearCloudSession,
  fetchCloudStatus,
  loadCloudSession,
  resolveCloudBaseUrl,
  uploadSummaries,
  type CloudSession,
  type CloudStatus,
} from './cloudClient';
import { reportClientLaunch, syncCrashReports } from './crashReporter';
import { t } from '../i18n';

export function CloudSettings() {
  const runtime = useRuntime();
  const [session, setSession] = useState<CloudSession | null>(() => loadCloudSession());
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const [serverUrl, setServerUrl] = useState(() => resolveCloudBaseUrl());
  const [activationCode, setActivationCode] = useState('');
  const [deviceName, setDeviceName] = useState(t('ui.cloud.cloudSettings.windowsComputer'));
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!session) {
      return;
    }
    void refresh(session);
  }, [session?.token]);

  async function refresh(current: CloudSession): Promise<void> {
    try {
      const next = await fetchCloudStatus(current);
      setStatus(next);
      setError('');
      if (next.device?.status === 'approved') {
        void reportClientLaunch();
        void syncCrashReports();
      }
    } catch (cause) {
      setError(
        t('ui.cloud.cloudSettings.failedToReadCloudAuthorization', { value: String(cause) }),
      );
    }
  }

  async function activate(): Promise<void> {
    if (!activationCode.trim()) {
      setError(t('ui.cloud.cloudSettings.pleaseFillInTheActivationCode'));
      return;
    }
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const result = await activateCloud(serverUrl, activationCode.trim(), deviceName);
      setSession(result.session);
      setStatus(result.status);
      setActivationCode('');
      setMessage(t('ui.cloud.cloudSettings.activationSuccessfulTheSummaryCanBeReportedAfter'));
      void reportClientLaunch();
      void syncCrashReports();
    } catch (cause) {
      setError(t('ui.cloud.cloudSettings.activationFailed', { value: String(cause) }));
    } finally {
      setBusy(false);
    }
  }

  async function syncSummaries(): Promise<void> {
    if (!session) {
      return;
    }
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const result = await uploadSummaries(session, runtime.runs);
      runtime.markSummariesSynced();
      setMessage(
        t('ui.cloud.cloudSettings.summaryBackfillCompletedAddedDuplicates', {
          accepted: result.accepted,
          duplicates: result.duplicates,
        }),
      );
      await refresh(session);
    } catch (cause) {
      setError(t('ui.cloud.cloudSettings.summaryBackfillFailed', { value: String(cause) }));
    } finally {
      setBusy(false);
    }
  }

  function disconnect(): void {
    clearCloudSession();
    setSession(null);
    setStatus(null);
    setMessage(t('ui.cloud.cloudSettings.theCloudConnectionHasBeenDisconnectedLocalTasks'));
  }

  return (
    <UiCard className="span-2 cloud-card">
      <Flex align="center" justify="space-between" gap={12} className="card-head">
        <Typography.Title level={2}>
          {t('ui.cloud.cloudSettings.cloudAuthorization')}
        </Typography.Title>
        <Tag color={session ? 'green' : 'default'}>
          {session
            ? t('ui.cloud.cloudSettings.connected')
            : t('ui.cloud.cloudSettings.notActivated')}
        </Tag>
      </Flex>
      <Typography.Paragraph type="secondary">
        {t('ui.cloud.cloudSettings.theCloudOnlySavesAuthorizationContentSummariesAn')}
      </Typography.Paragraph>

      {message ? <Alert type="success" showIcon title={message} /> : null}
      {error ? <Alert type="error" showIcon title={error} /> : null}

      {!session ? (
        <Form layout="vertical" className="antd-form">
          <div className="settings-field-grid settings-field-grid-3">
            <Form.Item label={t('ui.cloud.cloudSettings.cloudAddress')}>
              <UiInput
                className="text-input"
                value={serverUrl}
                onChange={(event) => setServerUrl(event.target.value)}
                placeholder="https://cloud.dingbantongshi.example"
              />
            </Form.Item>
            <Form.Item label={t('ui.cloud.cloudSettings.activationCode')}>
              <UiInput
                className="text-input"
                value={activationCode}
                onChange={(event) => setActivationCode(event.target.value.toUpperCase())}
                placeholder="FP-XXXX-XXXX"
              />
            </Form.Item>
            <Form.Item label={t('ui.cloud.cloudSettings.deviceName')}>
              <UiInput
                className="text-input"
                value={deviceName}
                onChange={(event) => setDeviceName(event.target.value)}
              />
            </Form.Item>
          </div>
          <div className="settings-actions">
            <UiButton
              type="button"
              className="primary"
              onClick={() => void activate()}
              disabled={busy}
            >
              {busy
                ? t('ui.cloud.cloudSettings.activating')
                : t('ui.cloud.cloudSettings.activateThisDevice')}
            </UiButton>
          </div>
        </Form>
      ) : (
        <div className="cloud-status">
          <Descriptions
            column={2}
            size="small"
            items={[
              {
                key: 'tenant',
                label: t('ui.cloud.cloudSettings.enterprise'),
                children: session.tenantName,
              },
              {
                key: 'plan',
                label: t('ui.cloud.cloudSettings.plan'),
                children: status?.license?.plan ?? session.plan,
              },
              {
                key: 'license',
                label: t('ui.cloud.cloudSettings.license'),
                children: status?.license?.state ?? session.licenseState,
              },
              {
                key: 'device',
                label: t('ui.cloud.cloudSettings.device'),
                children:
                  status?.device?.status === 'approved'
                    ? t('ui.cloud.cloudSettings.approved')
                    : status?.device?.status === 'pending'
                      ? t('ui.cloud.cloudSettings.waitForApprovalFromTheEnterpriseAdministrator')
                      : (status?.device?.status ?? t('ui.cloud.cloudSettings.unknown')),
              },
              {
                key: 'execution',
                label: t('ui.cloud.cloudSettings.cloudExecutionAuthorization'),
                children: status?.executionAllowed ? (
                  <Tag color="green">{t('ui.cloud.cloudSettings.normal')}</Tag>
                ) : (
                  <Tag color="orange">{t('ui.cloud.cloudSettings.restricted')}</Tag>
                ),
              },
              {
                key: 'expires',
                label: t('ui.cloud.cloudSettings.due'),
                children: status?.license?.expiresAt
                  ? new Date(status.license.expiresAt).toLocaleDateString('zh-CN')
                  : new Date(session.expiresAt).toLocaleDateString('zh-CN'),
              },
            ]}
          />

          <Space wrap className="button-row">
            <UiButton type="button" className="secondary" onClick={() => void refresh(session)}>
              {t('ui.cloud.cloudSettings.refreshAuthorization')}
            </UiButton>
            <UiButton
              type="button"
              className="primary"
              onClick={() => void syncSummaries()}
              disabled={busy || runtime.pendingSummaries === 0}
            >
              {busy
                ? t('ui.cloud.cloudSettings.processing')
                : t('ui.cloud.cloudSettings.backfillSummaries', {
                    pendingSummaries: runtime.pendingSummaries,
                  })}
            </UiButton>
            <UiButton type="button" className="danger" onClick={disconnect}>
              {t('ui.cloud.cloudSettings.disconnectFromTheCloud')}
            </UiButton>
          </Space>
          <Typography.Paragraph type="secondary" className="hint">
            {t('ui.cloud.cloudSettings.beforeTheDeviceIsApprovedItCanRun')}
          </Typography.Paragraph>
        </div>
      )}
    </UiCard>
  );
}
