import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Col,
  Flex,
  Form,
  Input,
  InputNumber,
  Row,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import { ReloadOutlined } from '@ant-design/icons';

import {
  evaluateSlo,
  fetchMetrics,
  fetchSlo,
  updateSlo,
  type OrgMetrics,
  type OrgSloConfig,
} from '../api';
import { EChart } from '../EChart';
import type { EChartsOption } from 'echarts';

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function duration(value: number): string {
  return `${(value / 1000).toFixed(1)}s`;
}

const SLO_LABELS: Record<string, string> = {
  success_rate: '成功率',
  p95_duration: 'P95 耗时',
  queue_wait: '最大队列等待',
  dead_letter: '死信',
  pending_redaction: '待脱敏证据',
};

interface SloFormValues {
  successRateTarget: number;
  p95Seconds: number;
  queueSeconds: number;
  webhookUrl?: string;
  webhookSecret?: string;
  cooldownMinutes: number;
  enabled: boolean;
}

export function ObservabilityPage() {
  const { message } = AntdApp.useApp();
  const [metrics, setMetrics] = useState<OrgMetrics | null>(null);
  const [slo, setSlo] = useState<OrgSloConfig | null>(null);
  const [days, setDays] = useState('7');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [form] = Form.useForm<SloFormValues>();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextMetrics, nextSlo] = await Promise.all([fetchMetrics(Number(days)), fetchSlo()]);
      setMetrics(nextMetrics);
      setSlo(nextSlo);
      form.setFieldsValue({
        successRateTarget: Math.round(nextSlo.successRateTarget * 100),
        p95Seconds: Math.round(nextSlo.p95DurationMs / 1000),
        queueSeconds: Math.round(nextSlo.maxQueueWaitMs / 1000),
        webhookUrl: nextSlo.webhookUrl,
        webhookSecret: '',
        cooldownMinutes: Math.round(nextSlo.alertCooldownMs / 60000),
        enabled: nextSlo.enabled,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, [days, form]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(values: SloFormValues): Promise<void> {
    setSaving(true);
    try {
      const next = await updateSlo({
        successRateTarget: values.successRateTarget / 100,
        p95DurationMs: values.p95Seconds * 1000,
        maxQueueWaitMs: values.queueSeconds * 1000,
        webhookUrl: values.webhookUrl?.trim() ?? '',
        ...(values.webhookSecret?.trim() ? { webhookSecret: values.webhookSecret.trim() } : {}),
        enabled: values.enabled,
        alertCooldownMs: values.cooldownMinutes * 60000,
      });
      setSlo(next);
      form.setFieldValue('webhookSecret', '');
      message.success('SLO 配置已保存');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  }

  async function evaluate(): Promise<void> {
    setSaving(true);
    try {
      const result = await evaluateSlo();
      setMetrics(result.metrics);
      setSlo(result.config);
      message.success(
        result.alertDelivery.sent
          ? 'SLO 告警已发送'
          : (result.alertDelivery.error ?? '当前没有需要发送的告警'),
      );
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  }

  const daily = metrics?.daily ?? [];
  const trendOption: EChartsOption = {
    color: ['#0e5f54', '#f25a2b'],
    tooltip: { trigger: 'axis' },
    legend: { top: 0, data: ['运行次数', '成功率'] },
    grid: { left: 48, right: 56, top: 40, bottom: 32 },
    xAxis: {
      type: 'category',
      data: daily.map((item) => item.date.slice(5)),
      axisLabel: { color: '#64748b' },
      axisLine: { lineStyle: { color: '#e2e8f0' } },
    },
    yAxis: [
      {
        type: 'value',
        name: '运行',
        axisLabel: { color: '#64748b' },
        splitLine: { lineStyle: { color: '#eef2f7' } },
      },
      {
        type: 'value',
        name: '成功率',
        max: 100,
        axisLabel: { color: '#64748b', formatter: '{value}%' },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: '运行次数',
        type: 'bar',
        barMaxWidth: 18,
        data: daily.map((item) => item.runs),
      },
      {
        name: '成功率',
        type: 'line',
        yAxisIndex: 1,
        smooth: true,
        showSymbol: true,
        data: daily.map((item) => Math.round(item.successRate * 1000) / 10),
      },
    ],
  };

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Flex align="flex-start" justify="space-between" gap={16} wrap>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            监控与告警
          </Typography.Title>
          <Typography.Text type="secondary">运行指标、SLO 达成情况和告警 Webhook。</Typography.Text>
        </div>
        <Space>
          <Select
            value={days}
            style={{ width: 140 }}
            onChange={setDays}
            options={[
              { value: '1', label: '最近 24 小时' },
              { value: '7', label: '最近 7 天' },
              { value: '30', label: '最近 30 天' },
            ]}
          />
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
        </Space>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}
      {metrics?.alerts.length ? (
        <Alert
          type={metrics.alerts.some((item) => item.severity === 'breach') ? 'error' : 'warning'}
          showIcon
          title="当前告警"
          description={metrics.alerts
            .map(
              (alert) =>
                `${SLO_LABELS[alert.code] ?? alert.code}：${alert.actual} / ${alert.target}`,
            )
            .join('；')}
        />
      ) : null}

      <Row gutter={[16, 16]}>
        {[
          ['运行总数', metrics?.runs.total ?? 0],
          ['成功率', metrics ? percent(metrics.runs.successRate) : '—'],
          ['P95 耗时', metrics ? duration(metrics.runs.p95DurationMs) : '—'],
          ['最大队列等待', metrics ? duration(metrics.queue.maxWaitMs) : '—'],
          ['死信', metrics?.queue.deadLetter ?? 0],
          ['待脱敏证据', metrics?.evidence.pendingRedaction ?? 0],
        ].map(([label, value]) => (
          <Col xs={12} md={8} xl={4} key={String(label)}>
            <Card>
              <Statistic title={label} value={value} />
            </Card>
          </Col>
        ))}
      </Row>

      <Card title="每日运行趋势">
        {daily.length ? (
          <EChart option={trendOption} height={300} />
        ) : (
          <Typography.Text type="secondary">当前窗口没有每日数据。</Typography.Text>
        )}
      </Card>

      <Card title="SLO 达成">
        <Row gutter={[16, 16]}>
          {(metrics?.slo ?? []).map((item) => (
            <Col xs={24} md={8} key={item.key}>
              <Card size="small">
                <Flex justify="space-between" align="center">
                  <Typography.Text strong>{SLO_LABELS[item.key] ?? item.key}</Typography.Text>
                  <Tag
                    color={
                      item.status === 'pass'
                        ? 'green'
                        : item.status === 'warn'
                          ? 'orange'
                          : item.status === 'breach'
                            ? 'red'
                            : 'default'
                    }
                  >
                    {item.status === 'pass'
                      ? '正常'
                      : item.status === 'warn'
                        ? '警告'
                        : item.status === 'breach'
                          ? '未达标'
                          : '暂无数据'}
                  </Tag>
                </Flex>
                <Statistic
                  value={item.key === 'success_rate' ? percent(item.actual) : duration(item.actual)}
                />
                <Typography.Text type="secondary">
                  目标 {item.key === 'success_rate' ? percent(item.target) : duration(item.target)}
                </Typography.Text>
              </Card>
            </Col>
          ))}
        </Row>
      </Card>

      <Card title="SLO 配置">
        <Form<SloFormValues>
          form={form}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void save(values)}
        >
          <div className="console-field-grid">
            <Form.Item label="成功率目标 %" name="successRateTarget">
              <InputNumber min={1} max={100} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="P95 目标（秒）" name="p95Seconds">
              <InputNumber min={1} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="队列等待目标（秒）" name="queueSeconds">
              <InputNumber min={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="告警冷却（分钟）" name="cooldownMinutes">
              <InputNumber min={1} max={1440} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="启用告警" name="enabled" valuePropName="checked">
              <Switch />
            </Form.Item>
          </div>
          <Form.Item label="告警 Webhook" name="webhookUrl">
            <Input placeholder="https://example.com/dingbantongshi/alerts" />
          </Form.Item>
          <Form.Item label="Webhook 密钥" name="webhookSecret">
            <Input.Password
              placeholder={slo?.webhookSecretConfigured ? '已配置，留空保持不变' : '可选'}
            />
          </Form.Item>
          <Flex justify="flex-end" gap={8}>
            <Button loading={saving} onClick={() => void evaluate()}>
              立即评估并告警
            </Button>
            <Button type="primary" htmlType="submit" loading={saving}>
              保存 SLO
            </Button>
          </Flex>
        </Form>
      </Card>

      <Card title="明细数据">
        <Table
          size="small"
          rowKey="date"
          pagination={false}
          dataSource={metrics?.daily ?? []}
          columns={[
            { title: '日期', dataIndex: 'date' },
            { title: '运行', dataIndex: 'runs' },
            {
              title: '成功率',
              render: (_value, row) => percent(row.successRate),
            },
            {
              title: '平均耗时',
              render: (_value, row) => duration(row.averageDurationMs),
            },
          ]}
        />
      </Card>
    </Space>
  );
}
