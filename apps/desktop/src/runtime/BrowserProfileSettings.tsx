import {
  Alert,
  App as AntdApp,
  Flex,
  Form,
  List,
  Modal,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
} from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

import {
  interpretLoginCheck,
  loadBrowserProfiles,
  loadProfileCheckSettings,
  loginCheckWorkflow,
  loginRescueWorkflow,
  proxySecretName,
  removeBrowserProfile,
  saveProfileCheckSettings,
  upsertBrowserProfile,
  type BrowserProfile,
  type ProfileCheckSettings,
  type ProfileLoginCheck,
} from '../browserProfiles';
import { UiButton, UiCard, UiInput } from '../ui/antd';
import { t } from '../i18n';

interface ProfileForm {
  name: string;
  server: string;
  bypass: string;
  username: string;
  passwordSecret?: string;
  userAgent: string;
  locale: string;
  timezoneId: string;
  viewportWidth: number;
  viewportHeight: number;
  deviceScaleFactor: number;
  platform: string;
  languages: string;
  webglVendor: string;
  webglRenderer: string;
  maskWebdriver: boolean;
  checkUrl: string;
  checkTarget: string;
  loginUrl: string;
}

interface ProfileHealth {
  name: string;
  file: string;
  exists: boolean;
  sizeBytes: number;
  lastModified: number | null;
  cookies: number;
  expiredCookies: number;
  origins: string[];
}

const EMPTY_FORM: ProfileForm = {
  name: '',
  server: '',
  bypass: '',
  username: '',
  userAgent: '',
  locale: '',
  timezoneId: '',
  viewportWidth: 1280,
  viewportHeight: 800,
  deviceScaleFactor: 1,
  platform: '',
  languages: '',
  webglVendor: '',
  webglRenderer: '',
  maskWebdriver: true,
  checkUrl: '',
  checkTarget: '',
  loginUrl: '',
};

function formFromProfile(profile: BrowserProfile): ProfileForm {
  return {
    ...EMPTY_FORM,
    name: profile.name,
    server: profile.proxy?.server ?? '',
    bypass: profile.proxy?.bypass ?? '',
    username: profile.proxy?.username ?? '',
    passwordSecret: profile.proxy?.passwordSecret,
    userAgent: profile.fingerprint?.userAgent ?? '',
    locale: profile.fingerprint?.locale ?? '',
    timezoneId: profile.fingerprint?.timezoneId ?? '',
    viewportWidth: profile.fingerprint?.viewportWidth ?? 1280,
    viewportHeight: profile.fingerprint?.viewportHeight ?? 800,
    deviceScaleFactor: profile.fingerprint?.deviceScaleFactor ?? 1,
    platform: profile.fingerprint?.platform ?? '',
    languages: (profile.fingerprint?.languages ?? []).join(', '),
    webglVendor: profile.fingerprint?.webglVendor ?? '',
    webglRenderer: profile.fingerprint?.webglRenderer ?? '',
    maskWebdriver: profile.fingerprint?.maskWebdriver ?? true,
    checkUrl: profile.checkUrl ?? '',
    checkTarget: profile.checkTarget ?? '',
    loginUrl: profile.loginUrl ?? '',
  };
}

function optional(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed || undefined;
}

export function BrowserProfileSettings() {
  const { message, modal } = AntdApp.useApp();
  const [profiles, setProfiles] = useState<BrowserProfile[]>(() => loadBrowserProfiles());
  const [health, setHealth] = useState<Record<string, ProfileHealth>>({});
  const [editing, setEditing] = useState<BrowserProfile | null | undefined>(undefined);
  const [form, setForm] = useState<ProfileForm>(EMPTY_FORM);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loginChecks, setLoginChecks] = useState<Record<string, ProfileLoginCheck>>({});
  const [checking, setChecking] = useState('');
  const [checkSettings, setCheckSettings] = useState<ProfileCheckSettings>(() =>
    loadProfileCheckSettings(),
  );

  const refreshHealth = useCallback(async () => {
    const entries = await Promise.all(
      profiles.map(async (profile) => {
        try {
          const result = await invoke<ProfileHealth>('browser_profile_health', {
            profile: profile.name,
          });
          return [profile.name, result] as const;
        } catch {
          return null;
        }
      }),
    );
    setHealth(
      Object.fromEntries(
        entries.filter((entry): entry is readonly [string, ProfileHealth] => entry !== null),
      ),
    );
  }, [profiles]);

  useEffect(() => {
    void refreshHealth();
  }, [refreshHealth]);

  function openNew(): void {
    setEditing(null);
    setForm({ ...EMPTY_FORM });
    setPassword('');
    setError('');
  }

  function openEdit(profile: BrowserProfile): void {
    setEditing(profile);
    setForm(formFromProfile(profile));
    setPassword('');
    setError('');
  }

  function update<K extends keyof ProfileForm>(key: K, value: ProfileForm[K]): void {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function save(): Promise<void> {
    const name = form.name.trim();
    if (!name) {
      setError(t('ui.runtime.browserProfileSettings.pleaseFillInYourIdentityName'));
      return;
    }
    if (form.server.trim() && !/^(https?|socks4|socks5):\/\//i.test(form.server.trim())) {
      setError(t('ui.runtime.browserProfileSettings.theProxyAddressMustBeginWithHttpHttps'));
      return;
    }
    if (editing && editing.name !== name) {
      setError(t('ui.runtime.browserProfileSettings.theNameCannotBeChangedWhenEditingAn'));
      return;
    }
    const secretName = form.server.trim()
      ? password
        ? proxySecretName(name)
        : form.passwordSecret
      : undefined;
    setBusy(true);
    setError('');
    try {
      if (password) {
        await invoke('save_credential', {
          name: proxySecretName(name),
          secret: password,
        });
      } else if (!form.server.trim() && form.passwordSecret) {
        await invoke('delete_credential', { name: form.passwordSecret }).catch(() => undefined);
      }
      const profile: BrowserProfile = {
        name,
        ...(form.server.trim()
          ? {
              proxy: {
                server: form.server.trim(),
                ...(optional(form.bypass) ? { bypass: form.bypass.trim() } : {}),
                ...(optional(form.username) ? { username: form.username.trim() } : {}),
                ...(secretName ? { passwordSecret: secretName } : {}),
              },
            }
          : {}),
        fingerprint: {
          ...(optional(form.userAgent) ? { userAgent: form.userAgent.trim() } : {}),
          ...(optional(form.locale) ? { locale: form.locale.trim() } : {}),
          ...(optional(form.timezoneId) ? { timezoneId: form.timezoneId.trim() } : {}),
          ...(form.viewportWidth > 0 ? { viewportWidth: Math.floor(form.viewportWidth) } : {}),
          ...(form.viewportHeight > 0 ? { viewportHeight: Math.floor(form.viewportHeight) } : {}),
          ...(form.deviceScaleFactor > 0 ? { deviceScaleFactor: form.deviceScaleFactor } : {}),
          ...(optional(form.platform) ? { platform: form.platform.trim() } : {}),
          ...(optional(form.languages)
            ? {
                languages: form.languages
                  .split(',')
                  .map((item) => item.trim())
                  .filter(Boolean),
              }
            : {}),
          ...(optional(form.webglVendor) ? { webglVendor: form.webglVendor.trim() } : {}),
          ...(optional(form.webglRenderer) ? { webglRenderer: form.webglRenderer.trim() } : {}),
          ...(form.maskWebdriver ? { maskWebdriver: true } : {}),
        },
        ...(optional(form.checkUrl) ? { checkUrl: form.checkUrl.trim() } : {}),
        ...(optional(form.checkTarget) ? { checkTarget: form.checkTarget.trim() } : {}),
        ...(optional(form.loginUrl) ? { loginUrl: form.loginUrl.trim() } : {}),
      };
      setProfiles(upsertBrowserProfile(profile));
      setEditing(undefined);
      setPassword('');
      message.success(t('ui.runtime.browserProfileSettings.browserIdentitySaved', { name: name }));
    } catch (cause) {
      setError(
        t('ui.runtime.browserProfileSettings.failedToSaveBrowserIdentity', {
          value: String(cause),
        }),
      );
    } finally {
      setBusy(false);
    }
  }

  function remove(profile: BrowserProfile): void {
    modal.confirm({
      title: t('ui.runtime.browserProfileSettings.deleteBrowserIdentity', { name: profile.name }),
      content: t(
        'ui.runtime.browserProfileSettings.deletingTheConfigurationWillNotDeleteSavedCookie',
      ),
      okText: t('ui.runtime.browserProfileSettings.delete'),
      cancelText: t('ui.runtime.browserProfileSettings.cancel'),
      okButtonProps: { danger: true },
      onOk: async () => {
        if (profile.proxy?.passwordSecret) {
          await invoke('delete_credential', { name: profile.proxy.passwordSecret }).catch(
            () => undefined,
          );
        }
        setProfiles(removeBrowserProfile(profile.name));
        message.success(t('ui.runtime.browserProfileSettings.browserIdentityRemoved'));
      },
    });
  }

  async function checkLogin(profile: BrowserProfile): Promise<void> {
    const workflow = loginCheckWorkflow(profile);
    if (!workflow) {
      message.info(t('ui.runtime.browserProfileSettings.loginCheckNotConfigured'));
      return;
    }
    setChecking(profile.name);
    try {
      const text = await invoke<string>('run_workflow', {
        workflowJson: JSON.stringify(workflow),
        workflowLibraryJson: '{}',
        keepBrowserOpen: false,
        browserProfile: profile.name,
        browserProfileConfig: JSON.stringify(profile),
      });
      const result = interpretLoginCheck(text);
      setLoginChecks((current) => ({ ...current, [profile.name]: result }));
      if (result.status === 'valid') {
        message.success(
          t('ui.runtime.browserProfileSettings.loginCheckValid', { name: profile.name }),
        );
      } else {
        message.warning(
          t('ui.runtime.browserProfileSettings.loginCheckExpired', {
            name: profile.name,
            value: result.message,
          }),
        );
      }
    } catch (cause) {
      const result: ProfileLoginCheck = { status: 'expired', message: String(cause) };
      setLoginChecks((current) => ({ ...current, [profile.name]: result }));
      message.error(
        t('ui.runtime.browserProfileSettings.loginCheckFailed', { value: String(cause) }),
      );
    } finally {
      setChecking('');
    }
  }

  function openLogin(profile: BrowserProfile): void {
    const workflow = loginRescueWorkflow(profile);
    if (!workflow) {
      message.info(t('ui.runtime.browserProfileSettings.loginUrlNotConfigured'));
      return;
    }
    void invoke<string>('run_workflow', {
      workflowJson: JSON.stringify(workflow),
      workflowLibraryJson: '{}',
      keepBrowserOpen: true,
      browserProfile: profile.name,
      browserProfileConfig: JSON.stringify(profile),
    }).then(
      () =>
        message.success(
          t('ui.runtime.browserProfileSettings.loginSessionSaved', { name: profile.name }),
        ),
      (cause) =>
        message.error(
          t('ui.runtime.browserProfileSettings.failedToOpenLoginPage', { value: String(cause) }),
        ),
    );
    message.info(t('ui.runtime.browserProfileSettings.loginPageOpened'));
  }

  function updateCheckSettings(next: ProfileCheckSettings): void {
    setCheckSettings(next);
    saveProfileCheckSettings(next);
  }

  return (
    <UiCard className="browser-profile-settings">
      <Flex align="center" justify="space-between" gap={12} className="card-head">
        <Typography.Title level={2}>
          {t('ui.runtime.browserProfileSettings.browserProxiesAndFingerprinting')}
        </Typography.Title>
        <Space>
          <Space size={6}>
            <Switch
              checked={checkSettings.enabled}
              onChange={(enabled) => updateCheckSettings({ ...checkSettings, enabled })}
            />
            <Typography.Text>
              {t('ui.runtime.browserProfileSettings.scheduledLoginCheck')}
            </Typography.Text>
            <Select
              size="small"
              style={{ width: 108 }}
              value={checkSettings.intervalHours}
              disabled={!checkSettings.enabled}
              onChange={(intervalHours) =>
                updateCheckSettings({ ...checkSettings, intervalHours: Number(intervalHours) })
              }
              options={[1, 6, 12, 24].map((hours) => ({
                value: hours,
                label: t('ui.runtime.browserProfileSettings.checkIntervalHours', { hours }),
              }))}
            />
          </Space>
          <UiButton type="button" className="secondary small" onClick={() => void refreshHealth()}>
            {t('ui.runtime.browserProfileSettings.refreshSessionHealth')}
          </UiButton>
          <UiButton type="button" className="primary small" onClick={openNew}>
            {t('ui.runtime.browserProfileSettings.createANewBrowserIdentity')}
          </UiButton>
        </Space>
      </Flex>
      <Typography.Paragraph type="secondary">
        {t('ui.runtime.browserProfileSettings.browserIdentitiesAreUsedToIsolateLoginStates')}
      </Typography.Paragraph>
      <Typography.Title level={3} className="panel-block-title">
        {t('ui.runtime.browserProfileSettings.configuredIdentities')}
      </Typography.Title>

      {profiles.length === 0 ? (
        <Alert
          type="info"
          showIcon
          title={t('ui.runtime.browserProfileSettings.browserIdentityHasNotBeenConfiguredYet')}
          description={t('ui.runtime.browserProfileSettings.whenNoIdentityIsConfiguredTheTaskUses')}
        />
      ) : (
        <List
          size="small"
          dataSource={profiles}
          renderItem={(profile) => {
            const itemHealth = health[profile.name];
            return (
              <List.Item
                actions={[
                  ...(loginCheckWorkflow(profile)
                    ? [
                        <UiButton
                          key="check"
                          type="button"
                          className="secondary small"
                          loading={checking === profile.name}
                          onClick={() => void checkLogin(profile)}
                        >
                          {t('ui.runtime.browserProfileSettings.verifyLogin')}
                        </UiButton>,
                      ]
                    : []),
                  ...(loginRescueWorkflow(profile)
                    ? [
                        <UiButton
                          key="login"
                          type="button"
                          className="secondary small"
                          onClick={() => openLogin(profile)}
                        >
                          {t('ui.runtime.browserProfileSettings.openLoginPage')}
                        </UiButton>,
                      ]
                    : []),
                  <UiButton
                    key="edit"
                    type="button"
                    className="secondary small"
                    onClick={() => openEdit(profile)}
                  >
                    {t('ui.runtime.browserProfileSettings.edit')}
                  </UiButton>,
                  <UiButton
                    key="delete"
                    type="button"
                    className="danger small"
                    onClick={() => remove(profile)}
                  >
                    {t('ui.runtime.browserProfileSettings.delete')}
                  </UiButton>,
                ]}
              >
                <List.Item.Meta
                  title={
                    <Space wrap>
                      <Typography.Text strong>{profile.name}</Typography.Text>
                      <Tag color={profile.proxy ? 'blue' : 'default'}>
                        {profile.proxy
                          ? t('ui.runtime.browserProfileSettings.proxy')
                          : t('ui.runtime.browserProfileSettings.directConnection')}
                      </Tag>
                      {profile.fingerprint?.maskWebdriver ? (
                        <Tag>{t('ui.runtime.browserProfileSettings.webdriverBlocking')}</Tag>
                      ) : null}
                      {itemHealth?.exists ? (
                        <Tag color={itemHealth.expiredCookies > 0 ? 'orange' : 'green'}>
                          {itemHealth.expiredCookies > 0
                            ? t('ui.runtime.browserProfileSettings.profileHealthExpiredTag', {
                                count: itemHealth.expiredCookies,
                              })
                            : t('ui.runtime.browserProfileSettings.profileHealthHealthy')}
                        </Tag>
                      ) : itemHealth ? (
                        <Tag>{t('ui.runtime.browserProfileSettings.profileHealthMissingTag')}</Tag>
                      ) : null}
                      {loginChecks[profile.name]?.status === 'valid' ? (
                        <Tag color="green">
                          {t('ui.runtime.browserProfileSettings.loginCheckValidTag')}
                        </Tag>
                      ) : loginChecks[profile.name]?.status === 'expired' ? (
                        <Tag color="red">
                          {t('ui.runtime.browserProfileSettings.loginCheckExpiredTag')}
                        </Tag>
                      ) : null}
                    </Space>
                  }
                  description={
                    <Space orientation="vertical" size={2}>
                      <Typography.Text type="secondary">
                        {profile.proxy?.server ??
                          t('ui.runtime.browserProfileSettings.directConnection')}{' '}
                        · UA：
                        {profile.fingerprint?.userAgent ??
                          t('ui.runtime.browserProfileSettings.default')}{' '}
                        · Locale：
                        {profile.fingerprint?.locale ??
                          t('ui.runtime.browserProfileSettings.default')}{' '}
                        {t('ui.runtime.browserProfileSettings.timeZone')}
                        {profile.fingerprint?.timezoneId ??
                          t('ui.runtime.browserProfileSettings.default')}
                      </Typography.Text>
                      {itemHealth ? (
                        <Typography.Text type={itemHealth.exists ? 'secondary' : 'warning'}>
                          {itemHealth.exists
                            ? [
                                t('ui.runtime.browserProfileSettings.profileHealthCookies', {
                                  count: itemHealth.cookies,
                                }),
                                itemHealth.expiredCookies
                                  ? t('ui.runtime.browserProfileSettings.profileHealthExpired', {
                                      count: itemHealth.expiredCookies,
                                    })
                                  : '',
                                itemHealth.lastModified
                                  ? t('ui.runtime.browserProfileSettings.profileHealthLastSaved', {
                                      time: new Date(itemHealth.lastModified).toLocaleString(),
                                    })
                                  : '',
                                itemHealth.origins.length
                                  ? t('ui.runtime.browserProfileSettings.profileHealthOrigins', {
                                      value: itemHealth.origins.join(', '),
                                    })
                                  : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')
                            : t('ui.runtime.browserProfileSettings.profileHealthMissing')}
                        </Typography.Text>
                      ) : null}
                    </Space>
                  }
                />
              </List.Item>
            );
          }}
        />
      )}

      <Modal
        open={editing !== undefined}
        width={720}
        title={
          editing
            ? t('ui.runtime.browserProfileSettings.editBrowserIdentity', { name: editing.name })
            : t('ui.runtime.browserProfileSettings.createANewBrowserIdentity')
        }
        okText={t('ui.runtime.browserProfileSettings.save')}
        cancelText={t('ui.runtime.browserProfileSettings.cancel')}
        confirmLoading={busy}
        onOk={() => void save()}
        onCancel={() => setEditing(undefined)}
        destroyOnHidden
      >
        {error ? <Alert type="error" showIcon title={error} /> : null}
        <Form layout="vertical">
          <Form.Item label={t('ui.runtime.browserProfileSettings.identityName')} required>
            <UiInput
              value={form.name}
              disabled={Boolean(editing)}
              onChange={(event) => update('name', event.target.value)}
              placeholder={t(
                'ui.runtime.browserProfileSettings.forExampleStoreAFinancialAccountNumber',
              )}
            />
          </Form.Item>
          <Typography.Title level={3}>
            {t('ui.runtime.browserProfileSettings.proxy')}
          </Typography.Title>
          <Form.Item
            label={t('ui.runtime.browserProfileSettings.proxyServerLeaveBlankForDirectConnection')}
          >
            <UiInput
              value={form.server}
              onChange={(event) => update('server', event.target.value)}
              placeholder={t('ui.runtime.browserProfileSettings.http1270018080OrSocks5')}
            />
          </Form.Item>
          <Form.Item
            label={t(
              'ui.runtime.browserProfileSettings.addressesToBypassTheProxyCommaSeparatedOptional',
            )}
          >
            <UiInput
              value={form.bypass}
              onChange={(event) => update('bypass', event.target.value)}
              placeholder="localhost,127.0.0.1,.internal"
            />
          </Form.Item>
          <Form.Item label={t('ui.runtime.browserProfileSettings.proxyUsernameOptional')}>
            <UiInput
              value={form.username}
              onChange={(event) => update('username', event.target.value)}
              autoComplete="off"
            />
          </Form.Item>
          <Form.Item
            label={
              form.passwordSecret
                ? t('ui.runtime.browserProfileSettings.proxyPasswordSavedLeaveBlankToKeepUnchanged')
                : t('ui.runtime.browserProfileSettings.proxyPasswordOptional')
            }
          >
            <UiInput
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="off"
              placeholder={
                form.passwordSecret
                  ? t('ui.runtime.browserProfileSettings.savedInCredentialsVault')
                  : ''
              }
            />
          </Form.Item>

          <Typography.Title level={3}>
            {t('ui.runtime.browserProfileSettings.fingerprint')}
          </Typography.Title>
          <Form.Item label="User-Agent">
            <UiInput
              value={form.userAgent}
              onChange={(event) => update('userAgent', event.target.value)}
              placeholder={t('ui.runtime.browserProfileSettings.leaveBlankToUseBrowserDefaultUa')}
            />
          </Form.Item>
          <Space wrap size={16}>
            <Form.Item label="Locale">
              <UiInput
                value={form.locale}
                onChange={(event) => update('locale', event.target.value)}
                placeholder="zh-CN"
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.browserProfileSettings.timeZone2')}>
              <UiInput
                value={form.timezoneId}
                onChange={(event) => update('timezoneId', event.target.value)}
                placeholder="Asia/Shanghai"
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.browserProfileSettings.platform')}>
              <UiInput
                value={form.platform}
                onChange={(event) => update('platform', event.target.value)}
                placeholder="Win32"
              />
            </Form.Item>
          </Space>
          <Space wrap size={16}>
            <Form.Item label={t('ui.runtime.browserProfileSettings.viewportWidth')}>
              <UiInput
                type="number"
                value={String(form.viewportWidth)}
                onChange={(event) => update('viewportWidth', Number(event.target.value))}
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.browserProfileSettings.viewportHeight')}>
              <UiInput
                type="number"
                value={String(form.viewportHeight)}
                onChange={(event) => update('viewportHeight', Number(event.target.value))}
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.browserProfileSettings.devicePixelRatio')}>
              <UiInput
                type="number"
                step="0.1"
                value={String(form.deviceScaleFactor)}
                onChange={(event) => update('deviceScaleFactor', Number(event.target.value))}
              />
            </Form.Item>
          </Space>
          <Form.Item label={t('ui.runtime.browserProfileSettings.listOfLanguagesCommaSeparated')}>
            <UiInput
              value={form.languages}
              onChange={(event) => update('languages', event.target.value)}
              placeholder="zh-CN,zh,en"
            />
          </Form.Item>
          <Space wrap size={16}>
            <Form.Item label={t('ui.runtime.browserProfileSettings.webglVendors')}>
              <UiInput
                value={form.webglVendor}
                onChange={(event) => update('webglVendor', event.target.value)}
                placeholder="Google Inc. (Intel)"
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.browserProfileSettings.webglRenderer')}>
              <UiInput
                value={form.webglRenderer}
                onChange={(event) => update('webglRenderer', event.target.value)}
                placeholder="ANGLE (Intel, Intel(R) UHD Graphics...)"
              />
            </Form.Item>
          </Space>
          <Form.Item label={t('ui.runtime.browserProfileSettings.blockNavigatorWebdriver')}>
            <Switch
              checked={form.maskWebdriver}
              onChange={(value) => update('maskWebdriver', value)}
            />
          </Form.Item>

          <Typography.Title level={3}>
            {t('ui.runtime.browserProfileSettings.loginCheckTitle')}
          </Typography.Title>
          <Form.Item label={t('ui.runtime.browserProfileSettings.loginCheckUrl')}>
            <UiInput
              value={form.checkUrl}
              onChange={(event) => update('checkUrl', event.target.value)}
              placeholder="https://shop.example.com/account"
            />
          </Form.Item>
          <Form.Item label={t('ui.runtime.browserProfileSettings.loginCheckTarget')}>
            <UiInput
              value={form.checkTarget}
              onChange={(event) => update('checkTarget', event.target.value)}
              placeholder={t('ui.runtime.browserProfileSettings.loginCheckTargetPlaceholder')}
            />
          </Form.Item>
          <Form.Item label={t('ui.runtime.browserProfileSettings.loginUrl')}>
            <UiInput
              value={form.loginUrl}
              onChange={(event) => update('loginUrl', event.target.value)}
              placeholder="https://shop.example.com/login"
            />
          </Form.Item>
        </Form>
      </Modal>
    </UiCard>
  );
}
