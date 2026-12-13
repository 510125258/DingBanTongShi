import { Alert, App as AntdApp, Flex, Form, Select, Space, Switch, Typography } from 'antd';
import { useEffect, useState } from 'react';

import {
  fetchOrgLdap,
  saveOrgLdap,
  testOrgLdap,
  type CloudAdminSession,
  type OrgLdapConfig,
} from '../cloud/cloudClient';
import { UiButton, UiCard, UiInput, UiTextArea } from '../ui/antd';
import { t } from '../i18n';

interface OrgLdapPanelProps {
  session: CloudAdminSession;
}

interface LdapForm {
  enabled: boolean;
  url: string;
  startTls: boolean;
  baseDn: string;
  bindDn: string;
  bindPassword: string;
  userFilter: string;
  emailAttribute: string;
  nameAttribute: string;
  groupAttribute: string;
  groupRoleMap: string;
  allowedDomains: string;
  defaultRole: string;
  autoCreateUsers: boolean;
}

const EMPTY_FORM: LdapForm = {
  enabled: false,
  url: '',
  startTls: true,
  baseDn: '',
  bindDn: '',
  bindPassword: '',
  userFilter: '(mail={{email}})',
  emailAttribute: 'mail',
  nameAttribute: 'displayName',
  groupAttribute: 'memberOf',
  groupRoleMap: '',
  allowedDomains: '',
  defaultRole: 'member',
  autoCreateUsers: true,
};

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function formFromConfig(config: OrgLdapConfig | null): LdapForm {
  if (!config) {
    return { ...EMPTY_FORM };
  }
  return {
    enabled: config.enabled,
    url: config.url,
    startTls: config.startTls,
    baseDn: config.baseDn,
    bindDn: config.bindDn,
    bindPassword: '',
    userFilter: config.userFilter,
    emailAttribute: config.emailAttribute,
    nameAttribute: config.nameAttribute,
    groupAttribute: config.groupAttribute,
    groupRoleMap: Object.entries(config.groupRoleMap ?? {})
      .map(([group, role]) => `${group}=${role}`)
      .join('\n'),
    allowedDomains: config.allowedDomains.join(', '),
    defaultRole: config.defaultRole,
    autoCreateUsers: config.autoCreateUsers,
  };
}

export function OrgLdapPanel({ session }: OrgLdapPanelProps) {
  const { message } = AntdApp.useApp();
  const [form, setForm] = useState<LdapForm>(EMPTY_FORM);
  const [config, setConfig] = useState<OrgLdapConfig | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    let active = true;
    setBusy(true);
    fetchOrgLdap(session)
      .then((next) => {
        if (!active) return;
        setConfig(next);
        setForm(formFromConfig(next));
      })
      .catch(
        (cause) =>
          active &&
          setError(
            t('ui.runtime.orgLdapPanel.failedToReadLdapConfiguration', {
              value: errorMessage(cause),
            }),
          ),
      )
      .finally(() => active && setBusy(false));
    return () => {
      active = false;
    };
  }, [session]);

  function update<K extends keyof LdapForm>(key: K, value: LdapForm[K]): void {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function save(): Promise<void> {
    if (form.enabled) {
      const missing: string[] = [];
      if (!form.url.trim()) missing.push('LDAP URL');
      if (!form.baseDn.trim()) missing.push('Base DN');
      if (!form.bindDn.trim()) missing.push('Bind DN');
      if (!config?.hasBindPassword && !form.bindPassword) {
        missing.push(t('ui.runtime.orgLdapPanel.bindPassword'));
      }
      if (!form.allowedDomains.trim()) {
        missing.push(t('ui.runtime.orgLdapPanel.allowedEmailDomainNames'));
      }
      if (missing.length > 0) {
        setError(
          t('ui.runtime.orgLdapPanel.fillInTheFollowingBeforeEnablingLdap', {
            value: missing.join('、'),
          }),
        );
        return;
      }
    }
    setBusy(true);
    setError('');
    const groupRoleMap: Record<string, string> = {};
    for (const line of form.groupRoleMap
      .split(/[\n;]+/)
      .map((item) => item.trim())
      .filter(Boolean)) {
      const separator = line.lastIndexOf('=');
      if (separator <= 0) continue;
      const group = line.slice(0, separator).trim();
      const role = line.slice(separator + 1).trim();
      if (group && ['admin', 'member', 'consultant', 'viewer'].includes(role)) {
        groupRoleMap[group] = role;
      }
    }
    try {
      const next = await saveOrgLdap(session, {
        enabled: form.enabled,
        url: form.url.trim(),
        startTls: form.startTls,
        baseDn: form.baseDn.trim(),
        bindDn: form.bindDn.trim(),
        ...(form.bindPassword ? { bindPassword: form.bindPassword } : {}),
        userFilter: form.userFilter.trim(),
        emailAttribute: form.emailAttribute.trim(),
        nameAttribute: form.nameAttribute.trim(),
        groupAttribute: form.groupAttribute.trim(),
        groupRoleMap,
        allowedDomains: form.allowedDomains
          .split(/[,，\s]+/)
          .map((item) => item.trim().replace(/^@/, ''))
          .filter(Boolean),
        defaultRole: form.defaultRole,
        autoCreateUsers: form.autoCreateUsers,
      });
      setConfig(next);
      setForm(formFromConfig(next));
      message.success(t('ui.runtime.orgLdapPanel.ldapConfigurationSaved'));
    } catch (cause) {
      setError(
        t('ui.runtime.orgLdapPanel.failedToSaveLdapConfiguration', {
          value: errorMessage(cause),
        }),
      );
    } finally {
      setBusy(false);
    }
  }

  async function runTest(): Promise<void> {
    setTesting(true);
    setTestResult(null);
    try {
      setTestResult(await testOrgLdap(session));
    } catch (cause) {
      setTestResult({ ok: false, message: errorMessage(cause) });
    } finally {
      setTesting(false);
    }
  }

  return (
    <UiCard className="org-ldap-panel">
      <Flex align="center" justify="space-between" gap={12} className="card-head">
        <Typography.Title level={2}>{t('ui.runtime.orgLdapPanel.ldapAdLogin')}</Typography.Title>
        <Space>
          {config?.updatedBy ? (
            <Typography.Text type="secondary">
              {t('ui.runtime.orgLdapPanel.lastUpdatedBy', { value: config.updatedBy })}
            </Typography.Text>
          ) : null}
          <UiButton
            type="button"
            className="secondary small"
            loading={testing}
            onClick={() => void runTest()}
          >
            {t('ui.runtime.orgLdapPanel.testConnection')}
          </UiButton>
          <UiButton
            type="button"
            className="primary small"
            loading={busy}
            onClick={() => void save()}
          >
            {t('ui.runtime.orgLdapPanel.save')}
          </UiButton>
        </Space>
      </Flex>
      <Typography.Paragraph type="secondary">
        {t('ui.runtime.orgLdapPanel.employeesSignInWithTheirDirectoryAccount')}
      </Typography.Paragraph>
      {error ? <Alert type="error" showIcon title={error} /> : null}
      {testResult ? (
        <Alert
          type={testResult.ok ? 'success' : 'warning'}
          showIcon
          title={
            testResult.ok
              ? t('ui.runtime.orgLdapPanel.connectionSucceeded')
              : t('ui.runtime.orgLdapPanel.connectionFailed')
          }
          description={testResult.message}
        />
      ) : null}

      <Form layout="vertical">
        <Form.Item label={t('ui.runtime.orgLdapPanel.enableLdapLogin')}>
          <Switch checked={form.enabled} onChange={(value) => update('enabled', value)} />
        </Form.Item>
        <Form.Item label={t('ui.runtime.orgLdapPanel.serverAddress')}>
          <UiInput
            value={form.url}
            onChange={(event) => update('url', event.target.value)}
            placeholder="ldaps://dc.example.com:636"
          />
        </Form.Item>
        <Form.Item label={t('ui.runtime.orgLdapPanel.startTls')}>
          <Switch checked={form.startTls} onChange={(value) => update('startTls', value)} />
        </Form.Item>
        <Form.Item label="Base DN">
          <UiInput
            value={form.baseDn}
            onChange={(event) => update('baseDn', event.target.value)}
            placeholder="dc=example,dc=com"
          />
        </Form.Item>
        <Form.Item label="Bind DN">
          <UiInput
            value={form.bindDn}
            onChange={(event) => update('bindDn', event.target.value)}
            placeholder="cn=svc-dingbantongshi,ou=service,dc=example,dc=com"
          />
        </Form.Item>
        <Form.Item
          label={
            config?.hasBindPassword
              ? t('ui.runtime.orgLdapPanel.bindPasswordSavedLeaveBlankToKeep')
              : t('ui.runtime.orgLdapPanel.bindPassword')
          }
        >
          <UiInput
            type="password"
            autoComplete="off"
            value={form.bindPassword}
            onChange={(event) => update('bindPassword', event.target.value)}
            placeholder={config?.hasBindPassword ? t('ui.runtime.orgLdapPanel.savedEncrypted') : ''}
          />
        </Form.Item>
        <Form.Item label={t('ui.runtime.orgLdapPanel.userFilter')}>
          <UiInput
            value={form.userFilter}
            onChange={(event) => update('userFilter', event.target.value)}
            placeholder="(&(objectClass=user)(mail={{email}}))"
          />
        </Form.Item>
        <Space wrap size={16}>
          <Form.Item label={t('ui.runtime.orgLdapPanel.emailAttribute')}>
            <UiInput
              value={form.emailAttribute}
              onChange={(event) => update('emailAttribute', event.target.value)}
              placeholder="mail"
            />
          </Form.Item>
          <Form.Item label={t('ui.runtime.orgLdapPanel.nameAttribute')}>
            <UiInput
              value={form.nameAttribute}
              onChange={(event) => update('nameAttribute', event.target.value)}
              placeholder="displayName"
            />
          </Form.Item>
          <Form.Item label={t('ui.runtime.orgLdapPanel.groupAttribute')}>
            <UiInput
              value={form.groupAttribute}
              onChange={(event) => update('groupAttribute', event.target.value)}
              placeholder="memberOf"
            />
          </Form.Item>
        </Space>
        <Form.Item label={t('ui.runtime.orgLdapPanel.groupRoleMap')}>
          <UiTextArea
            rows={3}
            value={form.groupRoleMap}
            onChange={(event) => update('groupRoleMap', event.target.value)}
            placeholder={t('ui.runtime.orgLdapPanel.groupRoleMapPlaceholder')}
          />
        </Form.Item>
        <Form.Item label={t('ui.runtime.orgLdapPanel.allowedEmailDomainNames')}>
          <UiInput
            value={form.allowedDomains}
            onChange={(event) => update('allowedDomains', event.target.value)}
            placeholder="example.com, subsidiary.example.com"
          />
        </Form.Item>
        <Space wrap size={16}>
          <Form.Item label={t('ui.runtime.orgLdapPanel.defaultRole')}>
            <Select
              value={form.defaultRole}
              onChange={(value) => update('defaultRole', value)}
              options={[
                { value: 'member', label: t('ui.runtime.orgLdapPanel.member') },
                { value: 'viewer', label: t('ui.runtime.orgLdapPanel.viewer') },
                { value: 'consultant', label: t('ui.runtime.orgLdapPanel.consultant') },
                { value: 'admin', label: t('ui.runtime.orgLdapPanel.admin') },
              ]}
            />
          </Form.Item>
          <Form.Item label={t('ui.runtime.orgLdapPanel.autoCreateUsersOnFirstLogin')}>
            <Switch
              checked={form.autoCreateUsers}
              onChange={(value) => update('autoCreateUsers', value)}
            />
          </Form.Item>
        </Space>
        <Typography.Paragraph type="secondary">
          {t('ui.runtime.orgLdapPanel.onlyEmailsInTheAllowedDomainsCanLogIn')}
        </Typography.Paragraph>
      </Form>
    </UiCard>
  );
}
