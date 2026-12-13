import {
  Alert,
  Empty,
  Form,
  InputNumber,
  Progress,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import { useCallback, useEffect, useState } from 'react';

import {
  evaluateOrgSlo,
  fetchOrgMetrics,
  fetchOrgSlo,
  updateOrgSlo,
  type CloudAdminSession,
  type OrgMetrics,
  type OrgSloAlert,
  type OrgSloConfig,
} from '../cloud/cloudClient';
import { UiButton, UiCard, UiInput } from '../ui/antd';
import { t } from '../i18n';

interface OrgMetricsPanelProps {
  session: CloudAdminSession;
}

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function duration(value: number): string {
  return `${(value / 1000).toFixed(1)}s`;
}

function bytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function alertLabel(alert: OrgSloAlert): string {
  if (alert.code === 'success_rate') {
    return t('ui.runtime.orgMetricsPanel.successRateAlert', {
      actual: percent(alert.actual),
      target: percent(alert.target),
    });
  }
  if (alert.code === 'p95_duration') {
    return t('ui.runtime.orgMetricsPanel.p95Alert', {
      actual: duration(alert.actual),
      target: duration(alert.target),
    });
  }
  if (alert.code === 'queue_wait') {
    return t('ui.runtime.orgMetricsPanel.queueAlert', {
      actual: duration(alert.actual),
      target: duration(alert.target),
    });
  }
  if (alert.code === 'dead_letter') {
    return t('ui.runtime.orgMetricsPanel.deadLetterAlert', { actual: alert.actual });
  }
  return t('ui.runtime.orgMetricsPanel.redactionAlert', { actual: alert.actual });
}

function sloLabel(key: OrgSloAlert['code']): string {
  if (key === 'success_rate') return t('ui.runtime.orgMetricsPanel.successRate');
  if (key === 'p95_duration') return t('ui.runtime.orgMetricsPanel.p95Duration');
  if (key === 'queue_wait') return t('ui.runtime.orgMetricsPanel.maxQueueWait');
  if (key === 'dead_letter') return t('ui.runtime.orgMetricsPanel.deadLetter');
  return t('ui.runtime.orgMetricsPanel.pendingRedaction');
}

function statusColor(status: string): string {
  if (status === 'pass') return 'green';
  if (status === 'warn') return 'orange';
  if (status === 'breach') return 'red';
  return 'default';
}

function statusLabel(status: string): string {
  if (status === 'pass') return t('ui.runtime.orgMetricsPanel.statusPass');
  if (status === 'warn') return t('ui.runtime.orgMetricsPanel.statusWarn');
  if (status === 'breach') return t('ui.runtime.orgMetricsPanel.statusBreach');
  return t('ui.runtime.orgMetricsPanel.statusUnknown');
}

function statusStroke(status: string): string {
  if (status === 'pass') return 'var(--success)';
  if (status === 'warn') return 'var(--warning)';
  if (status === 'breach') return 'var(--danger)';
  return 'var(--border)';
}

function sloValue(key: OrgSloAlert['code'], value: number): string {
  if (key === 'success_rate') return percent(value);
  if (key === 'dead_letter' || key === 'pending_redaction') return String(value);
  return duration(value);
}

function sloPercent(key: OrgSloAlert['code'], actual: number, target: number): number {
  if (key === 'success_rate') return Math.min(100, Math.round(actual * 100));
  if (target <= 0) return actual > 0 ? 100 : 0;
  return Math.min(100, Math.round((actual / target) * 100));
}

export function OrgMetricsPanel({ session }: OrgMetricsPanelProps) {
  const [metrics, setMetrics] = useState<OrgMetrics | null>(null);
  const [slo, setSlo] = useState<OrgSloConfig | null>(null);
  const [days, setDays] = useState('7');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [successPercent, setSuccessPercent] = useState(90);
  const [p95Seconds, setP95Seconds] = useState(120);
  const [queueSeconds, setQueueSeconds] = useState(60);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [cooldownMinutes, setCooldownMinutes] = useState(15);
  const [enabled, setEnabled] = useState(true);
  const canManage = session.user.role === 'owner' || session.user.role === 'admin';

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextMetrics, nextSlo] = await Promise.all([
        fetchOrgMetrics(session, Number(days)),
        fetchOrgSlo(session),
      ]);
      setMetrics(nextMetrics);
      setSlo(nextSlo);
      setSuccessPercent(Math.round(nextSlo.successRateTarget * 100));
      setP95Seconds(Math.round(nextSlo.p95DurationMs / 1000));
      setQueueSeconds(Math.round(nextSlo.maxQueueWaitMs / 1000));
      setWebhookUrl(nextSlo.webhookUrl);
      setWebhookSecret('');
      setCooldownMinutes(Math.round(nextSlo.alertCooldownMs / 60000));
      setEnabled(nextSlo.enabled);
    } catch (cause) {
      setError(t('ui.runtime.orgMetricsPanel.loadFailed', { value: String(cause) }));
    } finally {
      setLoading(false);
    }
  }, [days, session]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveSlo(): Promise<void> {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const next = await updateOrgSlo(session, {
        successRateTarget: successPercent / 100,
        p95DurationMs: p95Seconds * 1000,
        maxQueueWaitMs: queueSeconds * 1000,
        webhookUrl: webhookUrl.trim(),
        ...(webhookSecret.trim() ? { webhookSecret: webhookSecret.trim() } : {}),
        enabled,
        alertCooldownMs: cooldownMinutes * 60000,
      });
      setWebhookSecret('');
      setSlo(next);
      setNotice(t('ui.runtime.orgMetricsPanel.sloSaved'));
      await load();
    } catch (cause) {
      setError(t('ui.runtime.orgMetricsPanel.saveFailed', { value: String(cause) }));
    } finally {
      setSaving(false);
    }
  }

  async function clearSecret(): Promise<void> {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await updateOrgSlo(session, {
        successRateTarget: successPercent / 100,
        p95DurationMs: p95Seconds * 1000,
        maxQueueWaitMs: queueSeconds * 1000,
        webhookUrl: webhookUrl.trim(),
        webhookSecret: '',
        enabled,
        alertCooldownMs: cooldownMinutes * 60000,
      });
      setWebhookSecret('');
      setNotice(t('ui.runtime.orgMetricsPanel.secretCleared'));
      await load();
    } catch (cause) {
      setError(t('ui.runtime.orgMetricsPanel.saveFailed', { value: String(cause) }));
    } finally {
      setSaving(false);
    }
  }

  async function evaluate(): Promise<void> {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const result = await evaluateOrgSlo(session);
      setMetrics(result.metrics);
      setSlo(result.config);
      setNotice(
        result.alertDelivery.sent
          ? t('ui.runtime.orgMetricsPanel.alertSent')
          : result.alertDelivery.error
            ? t('ui.runtime.orgMetricsPanel.alertFailed', {
                value: result.alertDelivery.error,
              })
            : t('ui.runtime.orgMetricsPanel.noAlertNeeded'),
      );
    } catch (cause) {
      setError(t('ui.runtime.orgMetricsPanel.evaluateFailed', { value: String(cause) }));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <UiCard>
        <Space wrap align="center" style={{ width: '100%', justifyContent: 'space-between' }}>
          <div>
            <Typography.Title level={2}>{t('ui.runtime.orgMetricsPanel.title')}</Typography.Title>
            <Typography.Paragraph type="secondary">
              {t('ui.runtime.orgMetricsPanel.description')}
            </Typography.Paragraph>
          </div>
          <Space wrap>
            <Select
              value={days}
              onChange={setDays}
              options={[
                { value: '1', label: t('ui.runtime.orgMetricsPanel.last24Hours') },
                { value: '7', label: t('ui.runtime.orgMetricsPanel.last7Days') },
                { value: '30', label: t('ui.runtime.orgMetricsPanel.last30Days') },
              ]}
              style={{ width: 140 }}
            />
            <UiButton type="button" className="secondary small" onClick={() => void load()}>
              {t('common.refresh')}
            </UiButton>
          </Space>
        </Space>

        {error ? <Alert type="error" showIcon title={error} /> : null}
        {notice ? <Alert type="success" showIcon title={notice} /> : null}

        {metrics?.alerts.length ? (
          <Alert
            type={metrics.alerts.some((item) => item.severity === 'breach') ? 'error' : 'warning'}
            showIcon
            title={t('ui.runtime.orgMetricsPanel.activeAlerts')}
            description={
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {metrics.alerts.map((alert, index) => (
                  <li key={`${alert.code}-${index}`}>{alertLabel(alert)}</li>
                ))}
              </ul>
            }
          />
        ) : null}

        {metrics ? (
          <>
            <Typography.Title level={3} className="panel-block-title">
              {t('ui.runtime.orgMetricsPanel.coreMetricsTitle')}
            </Typography.Title>
            <div className="metric-cards">
              <UiCard size="small" className="stat-card metric-card">
                <Statistic
                  title={t('ui.runtime.orgMetricsPanel.successRate')}
                  value={percent(metrics.runs.successRate)}
                />
              </UiCard>
              <UiCard size="small" className="stat-card metric-card">
                <Statistic
                  title={t('ui.runtime.orgMetricsPanel.p95Duration')}
                  value={duration(metrics.runs.p95DurationMs)}
                />
              </UiCard>
              <UiCard size="small" className="stat-card metric-card">
                <Statistic
                  title={t('ui.runtime.orgMetricsPanel.maxQueueWait')}
                  value={duration(metrics.queue.maxWaitMs)}
                />
              </UiCard>
              <UiCard size="small" className="stat-card metric-card">
                <Statistic
                  title={t('ui.runtime.orgMetricsPanel.deadLetter')}
                  value={metrics.queue.deadLetter}
                />
              </UiCard>
              <UiCard size="small" className="stat-card metric-card">
                <Statistic
                  title={t('ui.runtime.orgMetricsPanel.pendingRedaction')}
                  value={metrics.evidence.pendingRedaction}
                />
              </UiCard>
            </div>

            <Space wrap size="large">
              <Tag color="blue">
                {t('ui.runtime.orgMetricsPanel.runs')}: {metrics.runs.total}
              </Tag>
              <Tag color="green">
                {t('ui.runtime.orgMetricsPanel.success')}: {metrics.runs.success}
              </Tag>
              <Tag color="red">
                {t('ui.runtime.orgMetricsPanel.failed')}: {metrics.runs.failed}
              </Tag>
              <Tag>
                {t('ui.runtime.orgMetricsPanel.queuePending')}: {metrics.queue.pending}
              </Tag>
              <Tag>
                {t('ui.runtime.orgMetricsPanel.robotsOnline')}: {metrics.robots.online}
              </Tag>
              <Tag>
                {t('ui.runtime.orgMetricsPanel.robotsBusy')}: {metrics.robots.busy}
              </Tag>
              <Tag>
                {t('ui.runtime.orgMetricsPanel.evidenceSize')}: {bytes(metrics.evidence.bytes)}
              </Tag>
            </Space>

            <Typography.Title level={3} className="panel-block-title">
              {t('ui.runtime.orgMetricsPanel.sloStatusTitle')}
            </Typography.Title>
            <div className="slo-cards">
              {metrics.slo.map((item) => (
                <UiCard size="small" key={item.key} className="slo-card">
                  <div className="slo-card-head">
                    <span className="slo-card-title">{sloLabel(item.key)}</span>
                    <Tag color={statusColor(item.status)}>{statusLabel(item.status)}</Tag>
                  </div>
                  <div className="slo-card-value">{sloValue(item.key, item.actual)}</div>
                  <div className="slo-card-target">
                    {t('ui.runtime.orgMetricsPanel.sloTarget', {
                      value: sloValue(item.key, item.target),
                    })}
                  </div>
                  <Progress
                    percent={sloPercent(item.key, item.actual, item.target)}
                    showInfo={false}
                    strokeColor={statusStroke(item.status)}
                    size={['100%', 6]}
                  />
                </UiCard>
              ))}
            </div>

            <Typography.Title level={3} className="panel-block-title">
              {t('ui.runtime.orgMetricsPanel.detailsTitle')}
            </Typography.Title>
            <Table
              size="small"
              rowKey="date"
              loading={loading}
              pagination={false}
              dataSource={[...metrics.daily].reverse()}
              columns={[
                { title: t('ui.runtime.orgMetricsPanel.date'), dataIndex: 'date' },
                { title: t('ui.runtime.orgMetricsPanel.runs'), dataIndex: 'runs' },
                {
                  title: t('ui.runtime.orgMetricsPanel.successRate'),
                  render: (_value, row) => percent(row.successRate),
                },
                {
                  title: t('ui.runtime.orgMetricsPanel.averageDuration'),
                  render: (_value, row) => duration(row.averageDurationMs),
                },
              ]}
            />

            {metrics.topErrors.length ? (
              <Table
                size="small"
                rowKey="code"
                pagination={false}
                dataSource={metrics.topErrors}
                columns={[
                  { title: t('ui.runtime.orgMetricsPanel.errorCode'), dataIndex: 'code' },
                  { title: t('ui.runtime.orgMetricsPanel.count'), dataIndex: 'count' },
                ]}
              />
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('ui.runtime.orgMetricsPanel.noErrors')}
              />
            )}
          </>
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t('ui.runtime.orgMetricsPanel.noMetrics')}
          />
        )}
      </UiCard>

      <UiCard className="slo-config">
        <Typography.Title level={2}>{t('ui.runtime.orgMetricsPanel.sloTitle')}</Typography.Title>
        <Typography.Paragraph type="secondary">
          {t('ui.runtime.orgMetricsPanel.sloDescription')}
        </Typography.Paragraph>
        <Form layout="vertical" className="slo-form">
          <div className="slo-config-section">
            <div className="slo-config-section-title">
              {t('ui.runtime.orgMetricsPanel.metricsTargets')}
            </div>
            <div className="slo-field-grid">
              <Form.Item label={t('ui.runtime.orgMetricsPanel.successTarget')}>
                <InputNumber
                  min={1}
                  max={100}
                  value={successPercent}
                  onChange={(value) => setSuccessPercent(Number(value) || 1)}
                  disabled={!canManage}
                  addonAfter="%"
                />
              </Form.Item>
              <Form.Item label={t('ui.runtime.orgMetricsPanel.p95Target')}>
                <InputNumber
                  min={1}
                  max={3600}
                  value={p95Seconds}
                  onChange={(value) => setP95Seconds(Number(value) || 1)}
                  disabled={!canManage}
                  addonAfter="s"
                />
              </Form.Item>
              <Form.Item label={t('ui.runtime.orgMetricsPanel.queueTarget')}>
                <InputNumber
                  min={0}
                  max={3600}
                  value={queueSeconds}
                  onChange={(value) => setQueueSeconds(Number(value) || 0)}
                  disabled={!canManage}
                  addonAfter="s"
                />
              </Form.Item>
              <Form.Item label={t('ui.runtime.orgMetricsPanel.cooldown')}>
                <InputNumber
                  min={1}
                  max={1440}
                  value={cooldownMinutes}
                  onChange={(value) => setCooldownMinutes(Number(value) || 1)}
                  disabled={!canManage}
                  addonAfter={t('ui.runtime.orgMetricsPanel.minutes')}
                />
              </Form.Item>
              <Form.Item label={t('ui.runtime.orgMetricsPanel.enabled')}>
                <Switch checked={enabled} onChange={setEnabled} disabled={!canManage} />
              </Form.Item>
            </div>
          </div>
          <div className="slo-config-section">
            <div className="slo-config-section-title">
              {t('ui.runtime.orgMetricsPanel.alertChannel')}
            </div>
            <div className="slo-field-grid slo-field-grid-notify">
              <Form.Item label={t('ui.runtime.orgMetricsPanel.webhook')}>
                <UiInput
                  value={webhookUrl}
                  onChange={(event) => setWebhookUrl(event.target.value)}
                  placeholder="https://example.com/dingbantongshi/alerts"
                  disabled={!canManage}
                />
              </Form.Item>
              <Form.Item label={t('ui.runtime.orgMetricsPanel.secret')}>
                <div className="slo-secret-row">
                  <UiInput
                    type="password"
                    value={webhookSecret}
                    onChange={(event) => setWebhookSecret(event.target.value)}
                    placeholder={t('ui.runtime.orgMetricsPanel.secretPlaceholder')}
                    disabled={!canManage}
                  />
                  <Tag color={slo?.webhookSecretConfigured ? 'green' : 'default'}>
                    {slo?.webhookSecretConfigured
                      ? t('ui.runtime.orgMetricsPanel.secretConfigured')
                      : t('ui.runtime.orgMetricsPanel.secretNotConfigured')}
                  </Tag>
                  {slo?.webhookSecretConfigured ? (
                    <UiButton
                      type="button"
                      className="danger small"
                      disabled={!canManage}
                      onClick={() => void clearSecret()}
                    >
                      {t('ui.runtime.orgMetricsPanel.clearSecret')}
                    </UiButton>
                  ) : null}
                </div>
              </Form.Item>
            </div>
          </div>
        </Form>
        <div className="slo-config-footer">
          <span className="slo-config-meta">
            {slo && slo.updatedAt !== new Date(0).toISOString() ? (
              <>
                {t('ui.runtime.orgMetricsPanel.lastUpdated', {
                  value: new Date(slo.updatedAt).toLocaleString(),
                  by: slo.updatedBy,
                })}
                {slo.lastAlertAt
                  ? ` · ${t('ui.runtime.orgMetricsPanel.lastAlert', {
                      status: slo.lastAlertStatus ?? 'failed',
                      value: new Date(slo.lastAlertAt).toLocaleString(),
                    })}`
                  : ''}
                {slo.lastAlertError ? ` · ${slo.lastAlertError}` : ''}
              </>
            ) : null}
          </span>
          <Space wrap>
            <UiButton
              type="button"
              className="secondary small"
              loading={saving}
              disabled={!canManage}
              onClick={() => void evaluate()}
            >
              {t('ui.runtime.orgMetricsPanel.evaluateNow')}
            </UiButton>
            <UiButton
              type="button"
              className="primary small"
              loading={saving}
              disabled={!canManage}
              onClick={() => void saveSlo()}
            >
              {t('ui.runtime.orgMetricsPanel.saveSlo')}
            </UiButton>
          </Space>
        </div>
      </UiCard>
    </Space>
  );
}
