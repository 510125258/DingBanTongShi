import { Alert, Descriptions, Flex, Form, Space, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';

import { UiButton, UiCard, UiInput } from '../ui/antd';
import {
  changePassword,
  disableTotp,
  enableTotp,
  fetchTotpStatus,
  loadAdminSession,
  setupTotp,
  type CloudAdminSession,
  type TotpStatus,
} from './cloudClient';
import { t } from '../i18n';

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export function AccountSecuritySettings() {
  const [session] = useState<CloudAdminSession | null>(() => loadAdminSession());
  const [status, setStatus] = useState<TotpStatus | null>(null);
  const [secret, setSecret] = useState('');
  const [otpauthUrl, setOtpauthUrl] = useState('');
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [currentPassword, setCurrentPassword] = useState('');
  const [nextPassword, setNextPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!session) {
      return;
    }
    void fetchTotpStatus(session)
      .then(setStatus)
      .catch((cause: unknown) =>
        setError(
          t('ui.cloud.accountSecuritySettings.failedToReadTwoFactorStatus', {
            value: errorMessage(cause),
          }),
        ),
      );
  }, [session]);

  async function startSetup(): Promise<void> {
    if (!session) {
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await setupTotp(session);
      setSecret(result.secret);
      setOtpauthUrl(result.otpauthUrl);
      setStatus((current) => ({
        enabled: current?.enabled ?? false,
        pending: true,
        recoveryCodesRemaining: current?.recoveryCodesRemaining ?? 0,
      }));
    } catch (cause) {
      setError(
        t('ui.cloud.accountSecuritySettings.failedToGenerateTwoFactorKey', {
          value: errorMessage(cause),
        }),
      );
    } finally {
      setBusy(false);
    }
  }

  async function confirmEnable(): Promise<void> {
    if (!session) {
      return;
    }
    if (!/^\d{6}$/.test(code.trim())) {
      setError(t('ui.cloud.accountSecuritySettings.pleaseEnterThe6DigitVerificationCodeFrom'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await enableTotp(session, code.trim());
      setStatus({
        enabled: true,
        pending: false,
        recoveryCodesRemaining: result.recoveryCodes.length,
      });
      setRecoveryCodes(result.recoveryCodes);
      setSecret('');
      setOtpauthUrl('');
      setCode('');
      setMessage(
        t('ui.cloud.accountSecuritySettings.twoFactorAuthenticationIsEnabledSaveYourRecovery'),
      );
    } catch (cause) {
      setError(
        t('ui.cloud.accountSecuritySettings.failedToEnableTwoFactorAuthentication', {
          value: errorMessage(cause),
        }),
      );
    } finally {
      setBusy(false);
    }
  }

  async function confirmDisable(): Promise<void> {
    if (!session) {
      return;
    }
    if (!code.trim()) {
      setError(t('ui.cloud.accountSecuritySettings.pleaseEnterTheCurrentVerificationCodeOrA'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await disableTotp(session, code.trim());
      setStatus({ enabled: false, pending: false, recoveryCodesRemaining: 0 });
      setRecoveryCodes([]);
      setCode('');
      setMessage(t('ui.cloud.accountSecuritySettings.twoFactorAuthenticationIsDisabled'));
    } catch (cause) {
      setError(
        t('ui.cloud.accountSecuritySettings.failedToDisableTwoFactorAuthentication', {
          value: errorMessage(cause),
        }),
      );
    } finally {
      setBusy(false);
    }
  }

  async function savePassword(): Promise<void> {
    if (!session) {
      return;
    }
    if (nextPassword.length < 10) {
      setError(t('ui.cloud.accountSecuritySettings.newPasswordMustBeAtLeast10Characters'));
      return;
    }
    if (nextPassword !== confirmPassword) {
      setError(t('ui.cloud.accountSecuritySettings.theNewPasswordsEnteredTwiceAreInconsistent'));
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await changePassword(session, currentPassword, nextPassword);
      setCurrentPassword('');
      setNextPassword('');
      setConfirmPassword('');
      setMessage(t('ui.cloud.accountSecuritySettings.theLoginPasswordHasBeenUpdatedOtherLogged'));
    } catch (cause) {
      setError(
        t('ui.cloud.accountSecuritySettings.failedToChangePassword', {
          value: errorMessage(cause),
        }),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <UiCard className="span-2 account-security">
      <Flex align="center" justify="space-between" gap={12} className="card-head">
        <Typography.Title level={2}>
          {t('ui.cloud.accountSecuritySettings.accountSecurityEnterpriseManagement')}
        </Typography.Title>
        <Tag color={status?.enabled ? 'green' : 'default'}>
          {status?.enabled
            ? t('ui.cloud.accountSecuritySettings.twoFactorAuthenticationIsOn')
            : t('ui.cloud.accountSecuritySettings.twoFactorAuthenticationIsNotEnabled')}
        </Tag>
      </Flex>
      <Typography.Paragraph type="secondary">
        {t('ui.cloud.accountSecuritySettings.addedTimeBasedOneTimeVerificationCodeTotp')}
      </Typography.Paragraph>

      {!session ? (
        <Alert
          type="info"
          showIcon
          title={t('ui.cloud.accountSecuritySettings.pleaseLogInToYourEnterpriseAccountIn')}
          description={t(
            'ui.cloud.accountSecuritySettings.twoFactorAuthenticationIsBoundToTheEnterprise',
          )}
        />
      ) : (
        <Typography.Paragraph type="secondary">
          {t('ui.cloud.accountSecuritySettings.currentAccount')}
          {session.user.name}（{session.user.email}） · {session.tenant.name}
        </Typography.Paragraph>
      )}

      {message ? <Alert type="success" showIcon title={message} /> : null}
      {error ? <Alert type="error" showIcon title={error} /> : null}

      {recoveryCodes.length > 0 ? (
        <Alert
          type="warning"
          showIcon
          title={t('ui.cloud.accountSecuritySettings.recoveryCodeOnlyDisplayedOnce')}
          description={
            <Space direction="vertical" size={4}>
              <Typography.Text>
                {t('ui.cloud.accountSecuritySettings.eachRecoveryCodeCanOnlyBeUsedOnce')}
              </Typography.Text>
              <Typography.Text code copyable={{ text: recoveryCodes.join('\n') }}>
                {recoveryCodes.join('  ')}
              </Typography.Text>
            </Space>
          }
        />
      ) : null}

      {session && status?.enabled ? (
        <Form layout="vertical">
          <Typography.Paragraph type="secondary">
            {t('ui.cloud.accountSecuritySettings.remainingRecoveryCodes')}
            {status.recoveryCodesRemaining} {t('ui.cloud.accountSecuritySettings.items')}
          </Typography.Paragraph>
          <Form.Item label={t('ui.cloud.accountSecuritySettings.verificationOrRecoveryCode')}>
            <UiInput
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder={t(
                'ui.cloud.accountSecuritySettings.text6DigitDynamicVerificationCodeOrXxxxXxxx',
              )}
              autoComplete="one-time-code"
            />
          </Form.Item>
          <UiButton type="button" danger disabled={busy} onClick={() => void confirmDisable()}>
            {busy
              ? t('ui.cloud.accountSecuritySettings.processing')
              : t('ui.cloud.accountSecuritySettings.turnOffTwoFactorAuthentication')}
          </UiButton>
        </Form>
      ) : session && secret ? (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert
            type="info"
            showIcon
            title={t('ui.cloud.accountSecuritySettings.addAccountInAuthenticator')}
            description={t(
              'ui.cloud.accountSecuritySettings.supportsTotpApplicationsSuchAsMicrosoftAuthentic',
            )}
          />
          <Descriptions
            column={1}
            size="small"
            bordered
            items={[
              {
                key: 'secret',
                label: t('ui.cloud.accountSecuritySettings.key'),
                children: (
                  <Typography.Text code copyable>
                    {secret}
                  </Typography.Text>
                ),
              },
              {
                key: 'url',
                label: 'otpauth',
                children: (
                  <Typography.Text code copyable={{ text: otpauthUrl }} ellipsis>
                    {otpauthUrl}
                  </Typography.Text>
                ),
              },
            ]}
          />
          <Form layout="vertical">
            <Form.Item
              label={t(
                'ui.cloud.accountSecuritySettings.text6DigitVerificationCodeInAuthenticator',
              )}
            >
              <UiInput
                value={code}
                onChange={(event) => setCode(event.target.value)}
                inputMode="numeric"
                maxLength={6}
                autoComplete="one-time-code"
                placeholder="000000"
              />
            </Form.Item>
          </Form>
          <Space wrap>
            <UiButton
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void confirmEnable()}
            >
              {busy
                ? t('ui.cloud.accountSecuritySettings.verifying')
                : t('ui.cloud.accountSecuritySettings.completeActivation')}
            </UiButton>
            <UiButton
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => {
                setSecret('');
                setOtpauthUrl('');
                setCode('');
              }}
            >
              {t('ui.cloud.accountSecuritySettings.cancel')}
            </UiButton>
          </Space>
        </Space>
      ) : session && status && !status.enabled ? (
        <UiButton
          type="button"
          className="primary"
          disabled={busy}
          onClick={() => void startSetup()}
        >
          {busy
            ? t('ui.cloud.accountSecuritySettings.generating')
            : t('ui.cloud.accountSecuritySettings.setUpTwoFactorAuthentication')}
        </UiButton>
      ) : null}

      {session ? (
        <>
          <Typography.Title level={3} className="panel-block-title">
            {t('ui.cloud.accountSecuritySettings.changeLoginPassword')}
          </Typography.Title>
          <Form layout="vertical">
            <div className="settings-field-grid settings-field-grid-3">
              <Form.Item label={t('ui.cloud.accountSecuritySettings.currentPassword')}>
                <UiInput
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                />
              </Form.Item>
              <Form.Item
                label={t('ui.cloud.accountSecuritySettings.newPasswordMinimum10Characters')}
              >
                <UiInput
                  type="password"
                  autoComplete="new-password"
                  value={nextPassword}
                  onChange={(event) => setNextPassword(event.target.value)}
                />
              </Form.Item>
              <Form.Item label={t('ui.cloud.accountSecuritySettings.confirmNewPassword')}>
                <UiInput
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                />
              </Form.Item>
            </div>
            <div className="settings-actions">
              <UiButton
                type="button"
                className="secondary"
                disabled={busy || !currentPassword || !nextPassword}
                onClick={() => void savePassword()}
              >
                {busy
                  ? t('ui.cloud.accountSecuritySettings.saving')
                  : t('ui.cloud.accountSecuritySettings.updatePassword')}
              </UiButton>
            </div>
          </Form>
        </>
      ) : null}
    </UiCard>
  );
}
