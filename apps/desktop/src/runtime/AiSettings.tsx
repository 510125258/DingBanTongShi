import { App as AntdApp, Alert, Flex, Form, Switch, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

import { UiButton, UiCard, UiInput } from '../ui/antd';
import { t } from '../i18n';

interface AiSettingsView {
  enabled: boolean;
  baseUrl: string;
  model: string;
  temperature: number;
  maxTokens: number;
  timeoutSeconds: number;
  hasApiKey: boolean;
  fallbackBaseUrl: string;
  fallbackModel: string;
  hasFallbackApiKey: boolean;
  privacyRedaction: boolean;
  autoRepair: boolean;
  inputPricePer1k: number;
  outputPricePer1k: number;
  dailyRequestLimit: number;
}

interface AiUsageSummary {
  file: string;
  requestsToday: number;
  tokensToday: number;
  costToday: number;
  requestsTotal: number;
  tokensTotal: number;
  costTotal: number;
}

interface AiProbeResult {
  ok: boolean;
  text?: string;
  model?: string;
  latencyMs?: number;
  error?: string;
}

const EMPTY: AiSettingsView = {
  enabled: false,
  baseUrl: '',
  model: '',
  temperature: 0.2,
  maxTokens: 1024,
  timeoutSeconds: 60,
  hasApiKey: false,
  fallbackBaseUrl: '',
  fallbackModel: '',
  hasFallbackApiKey: false,
  privacyRedaction: true,
  autoRepair: false,
  inputPricePer1k: 0,
  outputPricePer1k: 0,
  dailyRequestLimit: 0,
};

export function AiSettings() {
  const { message } = AntdApp.useApp();
  const [settings, setSettings] = useState<AiSettingsView>(EMPTY);
  const [apiKey, setApiKey] = useState('');
  const [fallbackApiKey, setFallbackApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [probe, setProbe] = useState<AiProbeResult | null>(null);
  const [usage, setUsage] = useState<AiUsageSummary | null>(null);

  useEffect(() => {
    let active = true;
    invoke<AiSettingsView>('get_ai_settings')
      .then((next) => active && setSettings(next))
      .catch(
        (cause) =>
          active &&
          setError(
            t('ui.runtime.aiSettings.failedToReadAiConfiguration', { value: String(cause) }),
          ),
      );
    void invoke<AiUsageSummary>('get_ai_usage')
      .then((next) => active && setUsage(next))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  function update<K extends keyof AiSettingsView>(key: K, value: AiSettingsView[K]): void {
    setSettings((current) => ({ ...current, [key]: value }));
  }

  async function save(showMessage = true): Promise<boolean> {
    setBusy(true);
    setError('');
    setProbe(null);
    try {
      const saved = await invoke<AiSettingsView>('save_ai_settings', {
        settings: {
          enabled: settings.enabled,
          baseUrl: settings.baseUrl,
          model: settings.model,
          autoRepair: settings.autoRepair,
          fallbackBaseUrl: settings.fallbackBaseUrl,
          fallbackModel: settings.fallbackModel,
          privacyRedaction: settings.privacyRedaction,
          inputPricePer1k: settings.inputPricePer1k,
          outputPricePer1k: settings.outputPricePer1k,
          dailyRequestLimit: settings.dailyRequestLimit,
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          ...(fallbackApiKey.trim() ? { fallbackApiKey: fallbackApiKey.trim() } : {}),
        },
      });
      setSettings(saved);
      setApiKey('');
      setFallbackApiKey('');
      if (showMessage) {
        message.success(t('ui.runtime.aiSettings.aiConfigurationSaved'));
      }
      return true;
    } catch (cause) {
      setError(t('ui.runtime.aiSettings.failedToSaveAiConfiguration', { value: String(cause) }));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function test(): Promise<void> {
    if (!(await save(false))) {
      return;
    }
    setBusy(true);
    setProbe(null);
    try {
      const result = await invoke<AiProbeResult>('test_ai_settings');
      setProbe(result);
      if (result.ok) {
        message.success(
          t('ui.runtime.aiSettings.aiConnectionIsNormal', {
            value: result.latencyMs ? `（${result.latencyMs}ms）` : '',
          }),
        );
      } else {
        message.error(result.error ?? t('ui.runtime.aiSettings.aiConnectionTestFailed'));
      }
    } catch (cause) {
      setError(t('ui.runtime.aiSettings.aiConnectionTestFailed2', { value: String(cause) }));
    } finally {
      setBusy(false);
    }
  }

  async function clearKey(): Promise<void> {
    setBusy(true);
    setError('');
    try {
      const saved = await invoke<AiSettingsView>('save_ai_settings', {
        settings: {
          enabled: settings.enabled,
          baseUrl: settings.baseUrl,
          model: settings.model,
          autoRepair: settings.autoRepair,
          clearApiKey: true,
        },
      });
      setSettings(saved);
      setApiKey('');
      message.success(t('ui.runtime.aiSettings.aiKeyCleared'));
    } catch (cause) {
      setError(t('ui.runtime.aiSettings.failedToClearAiKey', { value: String(cause) }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <UiCard className="ai-settings">
      <Flex align="flex-start" justify="space-between" gap={12} wrap>
        <div>
          <Typography.Title level={2}>{t('ui.runtime.aiSettings.aiCapabilities')}</Typography.Title>
          <Typography.Paragraph type="secondary">
            {t('ui.runtime.aiSettings.connectToOpenaiCompatibleLargeModelServicesDeeps')}
          </Typography.Paragraph>
        </div>
        <Tag color={settings.enabled ? 'green' : 'default'}>
          {settings.enabled
            ? t('ui.runtime.aiSettings.enabled')
            : t('ui.runtime.aiSettings.notEnabled')}
        </Tag>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}
      {probe ? (
        <Alert
          type={probe.ok ? 'success' : 'error'}
          showIcon
          title={
            probe.ok
              ? t('ui.runtime.aiSettings.connectedSuccessfully', {
                  value: probe.model ? ` · ${probe.model}` : '',
                  value2: probe.latencyMs ? ` · ${probe.latencyMs}ms` : '',
                })
              : (probe.error ?? t('ui.runtime.aiSettings.connectionFailed'))
          }
          description={
            probe.ok
              ? t('ui.runtime.aiSettings.modelResponse', { value: probe.text ?? '' })
              : undefined
          }
        />
      ) : null}

      <div className="setting-toggle-row">
        <div>
          <strong>{t('ui.runtime.aiSettings.enableAi')}</strong>
          <span>{t('ui.runtime.aiSettings.enableAiHint')}</span>
        </div>
        <Switch
          checked={settings.enabled}
          onChange={(value) => update('enabled', value)}
          aria-label={t('ui.runtime.aiSettings.enableAi')}
        />
      </div>

      <Form layout="vertical">
        <Typography.Title level={3} className="panel-block-title">
          {t('ui.runtime.aiSettings.primaryService')}
        </Typography.Title>
        <div className="settings-field-grid">
          <Form.Item label={t('ui.runtime.aiSettings.serviceAddress')}>
            <UiInput
              value={settings.baseUrl}
              onChange={(event) => update('baseUrl', event.target.value)}
              placeholder="https://api.deepseek.com/v1"
            />
          </Form.Item>
          <Form.Item label={t('ui.runtime.aiSettings.model')}>
            <UiInput
              value={settings.model}
              onChange={(event) => update('model', event.target.value)}
              placeholder="deepseek-chat"
            />
          </Form.Item>
          <Form.Item className="span-2" label="API Key">
            <UiInput
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={
                settings.hasApiKey
                  ? t('ui.runtime.aiSettings.alreadyConfiguredLeaveBlankToRemainUnchanged')
                  : t('ui.runtime.aiSettings.fillInTheServiceProviderApiKey')
              }
              autoComplete="new-password"
            />
          </Form.Item>
        </div>

        <Typography.Title level={3} className="panel-block-title">
          {t('ui.runtime.aiSettings.fallbackServiceTitle')}
        </Typography.Title>
        <div className="settings-field-grid">
          <Form.Item label={t('ui.runtime.aiSettings.fallbackServiceAddress')}>
            <UiInput
              value={settings.fallbackBaseUrl}
              onChange={(event) => update('fallbackBaseUrl', event.target.value)}
              placeholder="https://api.openai.com/v1"
            />
          </Form.Item>
          <Form.Item label={t('ui.runtime.aiSettings.fallbackModel')}>
            <UiInput
              value={settings.fallbackModel}
              onChange={(event) => update('fallbackModel', event.target.value)}
              placeholder="gpt-4o-mini"
            />
          </Form.Item>
          <Form.Item className="span-2" label={t('ui.runtime.aiSettings.fallbackApiKey')}>
            <UiInput
              type="password"
              value={fallbackApiKey}
              onChange={(event) => setFallbackApiKey(event.target.value)}
              placeholder={
                settings.hasFallbackApiKey
                  ? t('ui.runtime.aiSettings.alreadyConfiguredLeaveBlankToRemainUnchanged')
                  : t('ui.runtime.aiSettings.fillInTheServiceProviderApiKey')
              }
              autoComplete="new-password"
            />
          </Form.Item>
        </div>

        <Typography.Title level={3} className="panel-block-title">
          {t('ui.runtime.aiSettings.safetyAndRepair')}
        </Typography.Title>
        <div className="setting-toggle-row">
          <div>
            <strong>{t('ui.runtime.aiSettings.privacyRedaction')}</strong>
            <span>{t('ui.runtime.aiSettings.privacyRedactionHint')}</span>
          </div>
          <Switch
            checked={settings.privacyRedaction}
            onChange={(value) => update('privacyRedaction', value)}
            aria-label={t('ui.runtime.aiSettings.privacyRedaction')}
          />
        </div>
        <div className="setting-toggle-row">
          <div>
            <strong>{t('ui.runtime.aiSettings.aiElementAutomaticRepair')}</strong>
            <span>{t('ui.runtime.aiSettings.whenNormalPositioningFailsLetAiSelectOne')}</span>
          </div>
          <Switch
            checked={settings.autoRepair}
            onChange={(value) => update('autoRepair', value)}
            aria-label={t('ui.runtime.aiSettings.enableAiElementAutomaticRepair')}
          />
        </div>

        <Typography.Title level={3} className="panel-block-title">
          {t('ui.runtime.aiSettings.usageTitle')}
        </Typography.Title>
        <div className="settings-field-grid">
          <Form.Item label={t('ui.runtime.aiSettings.inputPricePer1k')}>
            <UiInput
              type="number"
              step="0.0001"
              value={String(settings.inputPricePer1k)}
              onChange={(event) => update('inputPricePer1k', Number(event.target.value) || 0)}
            />
          </Form.Item>
          <Form.Item label={t('ui.runtime.aiSettings.outputPricePer1k')}>
            <UiInput
              type="number"
              step="0.0001"
              value={String(settings.outputPricePer1k)}
              onChange={(event) => update('outputPricePer1k', Number(event.target.value) || 0)}
            />
          </Form.Item>
          <Form.Item label={t('ui.runtime.aiSettings.dailyRequestLimit')}>
            <UiInput
              type="number"
              min={0}
              value={String(settings.dailyRequestLimit)}
              onChange={(event) => update('dailyRequestLimit', Number(event.target.value) || 0)}
            />
          </Form.Item>
        </div>
        {usage ? (
          <Alert
            type="info"
            showIcon
            title={t('ui.runtime.aiSettings.usageToday', {
              requests: usage.requestsToday,
              tokens: usage.tokensToday,
              cost: usage.costToday,
            })}
            description={t('ui.runtime.aiSettings.usageTotal', {
              requests: usage.requestsTotal,
              tokens: usage.tokensTotal,
              cost: usage.costTotal,
              file: usage.file,
            })}
          />
        ) : null}

        <div className="settings-actions">
          <UiButton type="button" className="primary" disabled={busy} onClick={() => void save()}>
            {busy
              ? t('ui.runtime.aiSettings.processing')
              : t('ui.runtime.aiSettings.saveAiConfiguration')}
          </UiButton>
          <UiButton
            type="button"
            className="secondary"
            disabled={busy || !settings.enabled}
            onClick={() => void test()}
          >
            {t('ui.runtime.aiSettings.testConnection')}
          </UiButton>
          {settings.hasApiKey ? (
            <UiButton
              type="button"
              className="danger"
              disabled={busy}
              onClick={() => void clearKey()}
            >
              {t('ui.runtime.aiSettings.clearKey')}
            </UiButton>
          ) : null}
        </div>
      </Form>

      <Typography.Paragraph type="secondary" className="hint">
        {t('ui.runtime.aiSettings.theApiKeyIsEncryptedUsingWindowsDpapi')}
      </Typography.Paragraph>
    </UiCard>
  );
}
