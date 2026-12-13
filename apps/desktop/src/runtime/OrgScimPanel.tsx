import { Alert, App as AntdApp, Flex, Space, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';

import {
  fetchOrgScim,
  issueOrgScimToken,
  revokeOrgScimToken,
  type CloudAdminSession,
  type OrgScimStatus,
} from '../cloud/cloudClient';
import { UiButton, UiCard } from '../ui/antd';
import { t } from '../i18n';

interface OrgScimPanelProps {
  session: CloudAdminSession;
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export function OrgScimPanel({ session }: OrgScimPanelProps) {
  const { message, modal } = AntdApp.useApp();
  const [status, setStatus] = useState<OrgScimStatus | null>(null);
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetchOrgScim(session)
      .then((next) => active && setStatus(next))
      .catch(
        (cause) =>
          active &&
          setError(
            t('ui.runtime.orgScimPanel.failedToReadScimStatus', { value: errorMessage(cause) }),
          ),
      );
    return () => {
      active = false;
    };
  }, [session]);

  async function issue(): Promise<void> {
    setBusy(true);
    setError('');
    try {
      const result = await issueOrgScimToken(session);
      setToken(result.token);
      setStatus(await fetchOrgScim(session));
      message.success(t('ui.runtime.orgScimPanel.scimTokenGeneratedOldTokenExpiresImmediately'));
    } catch (cause) {
      setError(
        t('ui.runtime.orgScimPanel.failedToGenerateScimToken', { value: errorMessage(cause) }),
      );
    } finally {
      setBusy(false);
    }
  }

  function revoke(): void {
    modal.confirm({
      title: t('ui.runtime.orgScimPanel.revokeScimToken'),
      content: t('ui.runtime.orgScimPanel.afterRevocationTheIdentityProviderWillNotBe'),
      okText: t('ui.runtime.orgScimPanel.revoke'),
      cancelText: t('ui.runtime.orgScimPanel.cancel'),
      okButtonProps: { danger: true },
      onOk: async () => {
        setBusy(true);
        setError('');
        try {
          await revokeOrgScimToken(session);
          setToken('');
          setStatus(await fetchOrgScim(session));
          message.success(t('ui.runtime.orgScimPanel.scimTokenHasBeenRevoked'));
        } catch (cause) {
          setError(
            t('ui.runtime.orgScimPanel.failedToRevokeScimToken', { value: errorMessage(cause) }),
          );
        } finally {
          setBusy(false);
        }
      },
    });
  }

  const endpoint = `${session.baseUrl.replace(/\/+$/, '')}/scim/v2`;

  return (
    <UiCard className="scim-panel">
      <Flex align="center" justify="space-between" gap={12} className="card-head">
        <Typography.Title level={2}>
          {t('ui.runtime.orgScimPanel.scimAutomaticallyActivated')}
        </Typography.Title>
        <Tag color={status?.enabled ? 'green' : 'default'}>
          {status?.enabled
            ? t('ui.runtime.orgScimPanel.enabled')
            : t('ui.runtime.orgScimPanel.notEnabled')}
        </Tag>
      </Flex>
      <Typography.Paragraph type="secondary">
        {t('ui.runtime.orgScimPanel.useScim20ToLetIdentityProviders')}
      </Typography.Paragraph>
      <Space direction="vertical" size={10} style={{ width: '100%' }}>
        <Typography.Text>
          SCIM Base URL：
          <Typography.Text code copyable>
            {endpoint}
          </Typography.Text>
        </Typography.Text>
        <Typography.Text type="secondary">
          {t('ui.runtime.orgScimPanel.authenticationMethodHttpHeader')}{' '}
          <Typography.Text code>Authorization: Bearer &lt;SCIM token&gt;</Typography.Text>
        </Typography.Text>
        {status?.enabled ? (
          <Typography.Text type="secondary">
            {t('ui.runtime.orgScimPanel.recentlyGenerated')}
            {status.createdAt ?? '—'} · {status.createdBy ?? '—'}
          </Typography.Text>
        ) : null}
        {token ? (
          <Alert
            type="warning"
            showIcon
            title={t('ui.runtime.orgScimPanel.scimTokenShownOnlyOnce')}
            description={
              <Space direction="vertical" size={4}>
                <Typography.Text code copyable>
                  {token}
                </Typography.Text>
                <Typography.Text type="secondary">
                  {t('ui.runtime.orgScimPanel.pleasePasteIntoTheIdentityProviderSProvisioning')}
                </Typography.Text>
              </Space>
            }
          />
        ) : null}
        {error ? <Alert type="error" showIcon title={error} /> : null}
        <Space wrap>
          <UiButton
            type="button"
            className="primary small"
            disabled={busy}
            onClick={() => void issue()}
          >
            {busy
              ? t('ui.runtime.orgScimPanel.processing')
              : status?.enabled
                ? t('ui.runtime.orgScimPanel.regenerateToken')
                : t('ui.runtime.orgScimPanel.generateScimToken')}
          </UiButton>
          {status?.enabled ? (
            <UiButton type="button" className="danger small" disabled={busy} onClick={revoke}>
              {t('ui.runtime.orgScimPanel.revokeToken')}
            </UiButton>
          ) : null}
        </Space>
      </Space>
      <Typography.Paragraph type="secondary" className="hint">
        {t('ui.runtime.orgScimPanel.supportsUsersListCreateQueryPatchDeactivationGro')}
      </Typography.Paragraph>
    </UiCard>
  );
}
