import { Alert, Checkbox, Flex, List, Select, Space, Tag, Typography } from 'antd';

import { UiButton, UiCard } from './ui/antd';
import { PageHeader } from './ui/PageHeader';
import { featureFlags } from './config';
import { tData, useI18n } from './i18n';
import type { AppInfo, Role } from './types';
import { AccountSecuritySettings } from './cloud/AccountSecuritySettings';
import { CloudSettings } from './cloud/CloudSettings';
import { AiSettings } from './runtime/AiSettings';
import { FailureAlertSettings } from './runtime/FailureAlertSettings';
import { LocalBackupSettings } from './runtime/LocalBackupSettings';
import { BrowserProfileSettings } from './runtime/BrowserProfileSettings';
import { UpdateSettings } from './runtime/UpdateSettings';
import { RuntimeConcurrencySettings } from './runtime/RuntimeConcurrencySettings';
import { MarketplaceSettings } from './runtime/MarketplaceSettings';
import { PluginSettings } from './runtime/PluginSettings';
import { LocalRetentionSettings } from './runtime/LocalRetentionSettings';
import { CredentialVault } from './runtime/CredentialVault';
import { MobileDeviceMatrixSettings } from './runtime/MobileDeviceMatrixSettings';
import { JavaAccessPanel } from './runtime/JavaAccessPanel';
import { SelectorHealthPanel } from './runtime/SelectorHealthPanel';
import { startTransition, useDeferredValue, useEffect, useState, type ReactNode } from 'react';

export type SettingsSection =
  'general' | 'runtime' | 'data' | 'security' | 'intelligence' | 'extensions' | 'diagnostics';

const SECTION_TITLE_KEYS: Record<SettingsSection, string> = {
  general: 'view.settingsGeneral',
  runtime: 'view.settingsRuntime',
  data: 'view.settingsData',
  security: 'view.settingsSecurity',
  intelligence: 'view.settingsIntelligence',
  extensions: 'view.settingsExtensions',
  diagnostics: 'view.settingsDiagnostics',
};

const SECTION_DESCRIPTION_KEYS: Record<SettingsSection, string> = {
  general: 'settings.sectionDescriptions.general',
  runtime: 'settings.sectionDescriptions.runtime',
  data: 'settings.sectionDescriptions.data',
  security: 'settings.sectionDescriptions.security',
  intelligence: 'settings.sectionDescriptions.intelligence',
  extensions: 'settings.sectionDescriptions.extensions',
  diagnostics: 'settings.sectionDescriptions.diagnostics',
};

export interface SettingsViewProps {
  section: SettingsSection;
  info: AppInfo | null;
  status: string;
  role: Role;
  autostart: boolean | null;
  autostartBusy: boolean;
  onAutostartChange: (enabled: boolean) => void;
  onRoleChange: (role: Role) => void;
  onRefresh: () => void;
  onOpenDirectory: (kind: 'logs' | 'crashes') => void;
  onTestLog: () => void;
  onFrontendCrash: () => void;
  onRustPanic: () => void;
  onBrowserSmoke: () => void;
  onDesktopSmoke: () => void;
  onRunWorkflowDemo: () => void;
}

export function SettingsView({
  section,
  info,
  status,
  role,
  autostart,
  autostartBusy,
  onAutostartChange,
  onRoleChange,
  onRefresh,
  onOpenDirectory,
  onTestLog,
  onFrontendCrash,
  onRustPanic,
  onBrowserSmoke,
  onDesktopSmoke,
  onRunWorkflowDemo,
}: SettingsViewProps) {
  const { t } = useI18n();
  const deferredTab = useDeferredValue(section);
  const [mountedTabs, setMountedTabs] = useState<Set<string>>(() => new Set([section]));

  useEffect(() => {
    if (mountedTabs.has(section)) {
      return;
    }
    startTransition(() => {
      setMountedTabs((current) => {
        if (current.has(section)) {
          return current;
        }
        const nextSet = new Set(current);
        nextSet.add(section);
        return nextSet;
      });
    });
  }, [section, mountedTabs]);

  function renderPane(key: string, node: ReactNode): ReactNode {
    if (!mountedTabs.has(key)) {
      return null;
    }
    return (
      <div key={key} className="settings-pane-view" hidden={deferredTab !== key}>
        {node}
      </div>
    );
  }

  useEffect(() => {
    const content = document.querySelector('.content');
    content?.scrollTo({ top: 0 });
    const frame = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
    });
    return () => window.cancelAnimationFrame(frame);
  }, [deferredTab]);

  const appInfoCard = (
    <UiCard>
      <Typography.Title level={2}>{t('settings.appInfo')}</Typography.Title>
      <div className="settings-info-grid">
        <div className="settings-info-item">
          <span>{t('settings.name')}</span>
          <strong>{info?.name ?? '—'}</strong>
        </div>
        <div className="settings-info-item">
          <span>{t('settings.version')}</span>
          <strong>{info?.version ?? '—'}</strong>
        </div>
      </div>
      <div className="settings-path-list">
        <div className="settings-path-row">
          <span>{t('settings.logDir')}</span>
          <code>{info?.logDir ?? t('settings.loading')}</code>
          <UiButton
            className="secondary small"
            type="button"
            onClick={() => onOpenDirectory('logs')}
          >
            {t('settings.open')}
          </UiButton>
        </div>
        <div className="settings-path-row">
          <span>{t('settings.crashDir')}</span>
          <code>{info?.crashDir ?? t('settings.loading')}</code>
          <UiButton
            className="secondary small"
            type="button"
            onClick={() => onOpenDirectory('crashes')}
          >
            {t('settings.open')}
          </UiButton>
        </div>
      </div>
    </UiCard>
  );

  const securityCard = (
    <UiCard>
      <Typography.Title level={2}>{t('settings.security')}</Typography.Title>
      <List
        size="small"
        dataSource={[t('settings.security1'), t('settings.security2'), t('settings.security3')]}
        renderItem={(item) => <List.Item>{item}</List.Item>}
      />
    </UiCard>
  );

  const diagnosticsCard = (
    <UiCard>
      <Flex align="center" justify="space-between" gap={12} className="card-head">
        <Typography.Title level={2}>{t('settings.diagnostics')}</Typography.Title>
        <span className="muted">{t('settings.diagnosticsHint')}</span>
      </Flex>
      <div className="button-row">
        <UiButton className="secondary" type="button" onClick={onTestLog}>
          {t('settings.testLog')}
        </UiButton>
        <UiButton className="secondary" type="button" onClick={onFrontendCrash}>
          {t('settings.frontendError')}
        </UiButton>
        <UiButton className="secondary" type="button" onClick={onBrowserSmoke}>
          {t('settings.browserSmoke')}
        </UiButton>
        <UiButton className="secondary" type="button" onClick={onDesktopSmoke}>
          {t('settings.desktopSmoke')}
        </UiButton>
        <UiButton className="secondary" type="button" onClick={onRunWorkflowDemo}>
          {t('settings.runDemo')}
        </UiButton>
        <UiButton className="danger" type="button" onClick={onRustPanic}>
          {t('settings.rustPanic')}
        </UiButton>
      </div>
      <p className="hint">{t('settings.diagnosticsFooter')}</p>
      <SelectorHealthPanel />
      <JavaAccessPanel />
    </UiCard>
  );

  return (
    <div className="page">
      <PageHeader
        title={tData(SECTION_TITLE_KEYS[section])}
        description={tData(SECTION_DESCRIPTION_KEYS[section])}
        actions={
          <UiButton className="secondary" type="button" onClick={onRefresh}>
            {t('common.refresh')}
          </UiButton>
        }
      />

      {status ? <Alert type="info" showIcon title={status} /> : null}

      <div className="settings-pane">
        {renderPane(
          'general',
          <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
            {appInfoCard}
            <div className="settings-grid">
              <UiCard>
                <Typography.Title level={2}>{t('settings.startup')}</Typography.Title>
                <Typography.Paragraph type="secondary">
                  {t('settings.startupDescription')}
                </Typography.Paragraph>
                <Checkbox
                  checked={autostart === true}
                  disabled={autostart === null || autostartBusy}
                  onChange={(event) => onAutostartChange(event.target.checked)}
                >
                  {autostart === null
                    ? t('settings.autostartLoading')
                    : autostartBusy
                      ? t('settings.autostartBusy')
                      : t('settings.autostartLabel')}
                </Checkbox>
                <Typography.Paragraph type="secondary" className="hint">
                  {t('settings.startupHint')}
                </Typography.Paragraph>
              </UiCard>
              <UiCard>
                <Typography.Title level={2}>{t('settings.role')}</Typography.Title>
                <Typography.Paragraph type="secondary">
                  {t('settings.roleHint')}
                </Typography.Paragraph>
                <Select
                  value={role}
                  style={{ width: '100%' }}
                  onChange={(value) => onRoleChange(value as Role)}
                  options={[
                    { value: 'admin', label: t('settings.roleAdmin') },
                    { value: 'member', label: t('settings.roleMember') },
                  ]}
                />
              </UiCard>
              <UiCard className="settings-span-2">
                <Typography.Title level={2}>{t('settings.features')}</Typography.Title>
                <List
                  size="small"
                  dataSource={[
                    {
                      label: t('settings.featureEnterprise'),
                      enabled: featureFlags.enterpriseWorkspace,
                    },
                    {
                      label: t('settings.featureNatural'),
                      enabled: featureFlags.naturalLanguage,
                    },
                    {
                      label: t('settings.featureConsultant'),
                      enabled: featureFlags.consultantMode,
                    },
                  ]}
                  renderItem={(item) => (
                    <List.Item
                      extra={
                        <Tag color={item.enabled ? 'green' : 'default'}>
                          {item.enabled ? t('settings.enabled') : t('settings.disabled')}
                        </Tag>
                      }
                    >
                      {item.label}
                    </List.Item>
                  )}
                />
              </UiCard>
            </div>
          </Space>,
        )}

        {renderPane(
          'runtime',
          <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
            <MobileDeviceMatrixSettings />
            <BrowserProfileSettings />
            <RuntimeConcurrencySettings />
          </Space>,
        )}

        {renderPane(
          'data',
          <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
            <div className="settings-grid">
              <LocalRetentionSettings />
              <LocalBackupSettings />
            </div>
            <UpdateSettings />
            <CloudSettings />
          </Space>,
        )}

        {renderPane(
          'security',
          <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
            <CredentialVault />
            <AccountSecuritySettings />
            {securityCard}
          </Space>,
        )}

        {renderPane(
          'intelligence',
          <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
            <AiSettings />
            <FailureAlertSettings />
          </Space>,
        )}

        {renderPane(
          'extensions',
          <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
            <PluginSettings />
            <MarketplaceSettings />
          </Space>,
        )}

        {renderPane('diagnostics', diagnosticsCard)}
      </div>
    </div>
  );
}
