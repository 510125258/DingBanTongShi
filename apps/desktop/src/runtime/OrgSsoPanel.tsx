import { App as AntdApp, Alert, Flex, Form, Select, Space, Switch, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';

import {
  fetchOrgSso,
  saveOrgSso,
  type CloudAdminSession,
  type OrgSsoConfig,
} from '../cloud/cloudClient';
import { UiButton, UiCard, UiInput } from '../ui/antd';
import { t } from '../i18n';

interface OrgSsoPanelProps {
  session: CloudAdminSession;
}

interface SsoForm {
  enabled: boolean;
  issuer: string;
  clientId: string;
  clientSecret: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userinfoEndpoint: string;
  scopes: string;
  allowedDomains: string;
  defaultRole: string;
  autoCreateUsers: boolean;
}

const EMPTY_FORM: SsoForm = {
  enabled: false,
  issuer: '',
  clientId: '',
  clientSecret: '',
  authorizationEndpoint: '',
  tokenEndpoint: '',
  userinfoEndpoint: '',
  scopes: 'openid email profile',
  allowedDomains: '',
  defaultRole: 'member',
  autoCreateUsers: true,
};

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function formFromConfig(config: OrgSsoConfig | null): SsoForm {
  if (!config) {
    return { ...EMPTY_FORM };
  }
  return {
    enabled: config.enabled,
    issuer: config.issuer,
    clientId: config.clientId,
    clientSecret: '',
    authorizationEndpoint: config.authorizationEndpoint,
    tokenEndpoint: config.tokenEndpoint,
    userinfoEndpoint: config.userinfoEndpoint,
    scopes: config.scopes,
    allowedDomains: config.allowedDomains.join(', '),
    defaultRole: config.defaultRole,
    autoCreateUsers: config.autoCreateUsers,
  };
}

export function OrgSsoPanel({ session }: OrgSsoPanelProps) {
  const { message } = AntdApp.useApp();
  const [form, setForm] = useState<SsoForm>(EMPTY_FORM);
  const [config, setConfig] = useState<OrgSsoConfig | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setBusy(true);
    fetchOrgSso(session)
      .then((next) => {
        if (!active) return;
        setConfig(next);
        setForm(formFromConfig(next));
      })
      .catch(
        (cause) =>
          active &&
          setError(
            t('ui.runtime.orgSsoPanel.failedToReadSsoConfiguration', {
              value: errorMessage(cause),
            }),
          ),
      )
      .finally(() => active && setBusy(false));
    return () => {
      active = false;
    };
  }, [session]);

  function update<K extends keyof SsoForm>(key: K, value: SsoForm[K]): void {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function save(): Promise<void> {
    if (form.enabled) {
      const missing: string[] = [];
      if (!form.issuer.trim()) missing.push('Issuer');
      if (!form.clientId.trim()) missing.push('Client ID');
      if (!form.authorizationEndpoint.trim())
        missing.push(t('ui.runtime.orgSsoPanel.authorizationUrl'));
      if (!form.tokenEndpoint.trim()) missing.push(t('ui.runtime.orgSsoPanel.tokenAddress'));
      if (!form.userinfoEndpoint.trim()) missing.push(t('ui.runtime.orgSsoPanel.userinfoAddress'));
      if (!form.allowedDomains.trim())
        missing.push(t('ui.runtime.orgSsoPanel.allowedEmailDomainNames'));
      if (missing.length > 0) {
        setError(
          t('ui.runtime.orgSsoPanel.fillInTheFollowingBeforeEnablingSso', {
            value: missing.join('、'),
          }),
        );
        return;
      }
    }
    setBusy(true);
    setError('');
    try {
      const next = await saveOrgSso(session, {
        enabled: form.enabled,
        issuer: form.issuer.trim(),
        clientId: form.clientId.trim(),
        ...(form.clientSecret ? { clientSecret: form.clientSecret } : {}),
        authorizationEndpoint: form.authorizationEndpoint.trim(),
        tokenEndpoint: form.tokenEndpoint.trim(),
        userinfoEndpoint: form.userinfoEndpoint.trim(),
        scopes: form.scopes.trim(),
        allowedDomains: form.allowedDomains
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
        defaultRole: form.defaultRole,
        autoCreateUsers: form.autoCreateUsers,
      });
      setConfig(next);
      setForm((current) => ({ ...current, clientSecret: '' }));
      message.success(t('ui.runtime.orgSsoPanel.ssoConfigurationSaved'));
    } catch (cause) {
      setError(
        t('ui.runtime.orgSsoPanel.failedToSaveSsoConfiguration', { value: errorMessage(cause) }),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Space orientation="vertical" size="middle" className="org-sso-panel" style={{ width: '100%' }}>
      <UiCard>
        <Flex align="flex-start" justify="space-between" gap={12} wrap>
          <div>
            <Typography.Title level={2}>
              {t('ui.runtime.orgSsoPanel.enterpriseSso')}
            </Typography.Title>
            <Typography.Paragraph type="secondary">
              {t('ui.runtime.orgSsoPanel.configureTheOidcEnterpriseIdentityProviderTheWeb')}
            </Typography.Paragraph>
          </div>
          <Tag color={form.enabled ? 'green' : 'default'}>
            {form.enabled
              ? t('ui.runtime.orgSsoPanel.enabled')
              : t('ui.runtime.orgSsoPanel.notEnabled')}
          </Tag>
        </Flex>

        {error ? <Alert type="error" showIcon title={error} /> : null}

        <div className="sso-enable-row">
          <div>
            <strong>{t('ui.runtime.orgSsoPanel.enableSso')}</strong>
            <span>{t('ui.runtime.orgSsoPanel.enableHint')}</span>
          </div>
          <Switch checked={form.enabled} onChange={(value) => update('enabled', value)} />
        </div>

        <Form layout="vertical">
          <Typography.Title level={3} className="panel-block-title">
            {t('ui.runtime.orgSsoPanel.connectionTitle')}
          </Typography.Title>
          <div className="sso-grid">
            <Form.Item label="Issuer">
              <UiInput
                value={form.issuer}
                onChange={(event) => update('issuer', event.target.value)}
                placeholder="https://idp.example.com"
              />
            </Form.Item>
            <Form.Item label="Client ID">
              <UiInput
                value={form.clientId}
                onChange={(event) => update('clientId', event.target.value)}
                placeholder="dingbantongshi-client"
              />
            </Form.Item>
            <Form.Item label="Client Secret">
              <UiInput
                type="password"
                value={form.clientSecret}
                onChange={(event) => update('clientSecret', event.target.value)}
                placeholder={
                  config?.hasClientSecret
                    ? t('ui.runtime.orgSsoPanel.alreadyConfiguredLeaveBlankToRemainUnchanged')
                    : t('ui.runtime.orgSsoPanel.fillInOidcClientSecret')
                }
                autoComplete="new-password"
              />
            </Form.Item>
          </div>

          <Typography.Title level={3} className="panel-block-title">
            {t('ui.runtime.orgSsoPanel.oidcEndpoints')}
          </Typography.Title>
          <div className="sso-grid">
            <Form.Item label={t('ui.runtime.orgSsoPanel.authorizationUrl')}>
              <UiInput
                value={form.authorizationEndpoint}
                onChange={(event) => update('authorizationEndpoint', event.target.value)}
                placeholder="https://idp.example.com/oauth/authorize"
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.orgSsoPanel.tokenAddress')}>
              <UiInput
                value={form.tokenEndpoint}
                onChange={(event) => update('tokenEndpoint', event.target.value)}
                placeholder="https://idp.example.com/oauth/token"
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.orgSsoPanel.userinfoAddress')}>
              <UiInput
                value={form.userinfoEndpoint}
                onChange={(event) => update('userinfoEndpoint', event.target.value)}
                placeholder="https://idp.example.com/oauth/userinfo"
              />
            </Form.Item>
          </div>

          <Typography.Title level={3} className="panel-block-title">
            {t('ui.runtime.orgSsoPanel.loginPolicy')}
          </Typography.Title>
          <div className="sso-grid sso-grid-policy">
            <Form.Item label="Scopes">
              <UiInput
                value={form.scopes}
                onChange={(event) => update('scopes', event.target.value)}
                placeholder="openid email profile"
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.orgSsoPanel.allowedEmailDomainNamesCommaSeparated')}>
              <UiInput
                value={form.allowedDomains}
                onChange={(event) => update('allowedDomains', event.target.value)}
                placeholder="example.com, company.com"
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.orgSsoPanel.defaultRoleOnFirstLogin')}>
              <Select
                value={form.defaultRole}
                onChange={(value) => update('defaultRole', value)}
                options={[
                  { value: 'member', label: t('ui.runtime.orgSsoPanel.member') },
                  { value: 'admin', label: t('ui.runtime.orgSsoPanel.enterpriseAdministrator') },
                  { value: 'consultant', label: t('ui.runtime.orgSsoPanel.consultant') },
                  { value: 'viewer', label: t('ui.runtime.orgSsoPanel.readOnly') },
                ]}
              />
            </Form.Item>
            <Form.Item
              label={t('ui.runtime.orgSsoPanel.automaticallyCreateUsers')}
              extra={t('ui.runtime.orgSsoPanel.autoCreateHint')}
            >
              <Switch
                checked={form.autoCreateUsers}
                onChange={(value) => update('autoCreateUsers', value)}
              />
            </Form.Item>
          </div>

          <div className="sso-form-actions">
            <UiButton type="button" className="primary" disabled={busy} onClick={() => void save()}>
              {busy
                ? t('ui.runtime.orgSsoPanel.saving')
                : t('ui.runtime.orgSsoPanel.saveSsoConfiguration')}
            </UiButton>
          </div>
        </Form>
      </UiCard>

      <UiCard>
        <Typography.Title level={2}>
          {t('ui.runtime.orgSsoPanel.integrationTitle')}
        </Typography.Title>
        <Typography.Paragraph type="secondary">
          {t('ui.runtime.orgSsoPanel.integrationHint')}
        </Typography.Paragraph>
        <div className="sso-endpoint-list">
          <div className="sso-endpoint-row">
            <span>{t('ui.runtime.orgSsoPanel.callbackAddress')}</span>
            <code>{session.baseUrl.replace(/\/+$/, '')}/v1/auth/sso/callback</code>
          </div>
          <div className="sso-endpoint-row">
            <span>{t('ui.runtime.orgSsoPanel.webConsoleUrlLabel')}</span>
            <code>{session.baseUrl.replace(/\/+$/, '')}/console/</code>
          </div>
        </div>
        <Typography.Paragraph type="secondary" className="hint">
          {t('ui.runtime.orgSsoPanel.theSsoUserSEmailDomainNameMust')}
        </Typography.Paragraph>
      </UiCard>
    </Space>
  );
}
