import { App as AntdApp, Alert, Form, InputNumber, Select, Switch, Typography } from 'antd';
import { useState } from 'react';

import {
  loadFailureAlertConfig,
  notifyFailure,
  saveFailureAlertConfig,
  type AlertProvider,
  type FailureAlertConfig,
} from '../failureAlert';
import { UiButton, UiCard, UiInput } from '../ui/antd';
import { t, tData } from '../i18n';

const PROVIDERS: Array<{ value: AlertProvider; label: string }> = [
  { value: 'wecom', label: 'ui.runtime.failureAlertSettings.enterpriseWechatGroupRobot' },
  { value: 'dingtalk', label: 'ui.runtime.failureAlertSettings.dingtalkGroupBot' },
  { value: 'feishu', label: 'ui.runtime.failureAlertSettings.larkGroupBot' },
  { value: 'generic', label: 'ui.runtime.failureAlertSettings.genericJsonWebhook' },
];

export function FailureAlertSettings() {
  const { message } = AntdApp.useApp();
  const [config, setConfig] = useState<FailureAlertConfig>(() => loadFailureAlertConfig());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');

  function update<K extends keyof FailureAlertConfig>(key: K, value: FailureAlertConfig[K]): void {
    setConfig((current) => ({ ...current, [key]: value }));
  }

  function save(showMessage = true): boolean {
    if (config.enabled && !/^https?:\/\//i.test(config.webhookUrl.trim())) {
      setError(t('ui.runtime.failureAlertSettings.pleaseFillInTheWebhookAddressStartingWith'));
      return false;
    }
    saveFailureAlertConfig({
      ...config,
      webhookUrl: config.webhookUrl.trim(),
    });
    setError('');
    if (showMessage) {
      message.success(t('ui.runtime.failureAlertSettings.failureAlertSettingsSaved'));
    }
    return true;
  }

  async function test(): Promise<void> {
    if (!save(false)) {
      return;
    }
    setBusy(true);
    setResult('');
    setError('');
    try {
      const sent = await notifyFailure(
        {
          taskName: t('ui.runtime.failureAlertSettings.dingbantongshiAlarmTest'),
          runId: `alert-test-${Date.now()}`,
          errorCode: 'ALERT_TEST',
          businessMessage: t('ui.runtime.failureAlertSettings.thisIsAFailedAlertTestMessage'),
          failedStep: t('ui.runtime.failureAlertSettings.testSteps'),
          startedAt: new Date().toISOString(),
          durationMs: 1200,
          source: 'local',
        },
        { force: true },
      );
      if (sent.sent) {
        setResult(t('ui.runtime.failureAlertSettings.theTestMessageHasBeenSent'));
      } else {
        setError(sent.error ?? t('ui.runtime.failureAlertSettings.testMessageNotSent'));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <UiCard className="failure-alert-settings">
      <Typography.Title level={2}>
        {t('ui.runtime.failureAlertSettings.failureAlert')}
      </Typography.Title>
      <Typography.Paragraph type="secondary">
        {t('ui.runtime.failureAlertSettings.whenATaskFailsToRunAnAlert')}
      </Typography.Paragraph>
      {error ? <Alert type="error" showIcon title={error} /> : null}
      {result ? <Alert type="success" showIcon title={result} /> : null}
      <div className="setting-toggle-row">
        <strong>{t('ui.runtime.failureAlertSettings.enableFailureAlert')}</strong>
        <Switch
          checked={config.enabled}
          onChange={(value) => update('enabled', value)}
          aria-label={t('ui.runtime.failureAlertSettings.enableFailureAlert')}
        />
      </div>

      <Form layout="vertical" style={{ marginTop: 16 }}>
        <div className="settings-field-grid">
          <Form.Item label={t('ui.runtime.failureAlertSettings.alertChannel')}>
            <Select
              value={config.provider}
              onChange={(value) => update('provider', value as AlertProvider)}
              options={PROVIDERS.map((item) => ({ value: item.value, label: tData(item.label) }))}
            />
          </Form.Item>
          <Form.Item label={t('ui.runtime.failureAlertSettings.silentIntervalMinutes')}>
            <InputNumber
              min={0}
              max={1440}
              value={config.cooldownMinutes}
              onChange={(value) => update('cooldownMinutes', Number(value ?? 5))}
            />
          </Form.Item>
          <Form.Item className="span-2" label={t('ui.runtime.failureAlertSettings.webhookAddress')}>
            <UiInput
              value={config.webhookUrl}
              onChange={(event) => update('webhookUrl', event.target.value)}
              placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=..."
            />
          </Form.Item>
        </div>
        <div className="settings-actions">
          <UiButton type="button" className="primary" onClick={() => save()}>
            {t('ui.runtime.failureAlertSettings.saveAlertConfiguration')}
          </UiButton>
          <UiButton type="button" className="secondary" disabled={busy} onClick={() => void test()}>
            {busy
              ? t('ui.runtime.failureAlertSettings.sending')
              : t('ui.runtime.failureAlertSettings.sendTestMessage')}
          </UiButton>
        </div>
      </Form>
      <Typography.Paragraph type="secondary" className="hint">
        {t('ui.runtime.failureAlertSettings.theSameTaskAndTheSameErrorCode')}
      </Typography.Paragraph>
    </UiCard>
  );
}
