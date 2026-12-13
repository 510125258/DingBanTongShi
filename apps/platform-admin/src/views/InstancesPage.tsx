import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Flex,
  Input,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import { ReloadOutlined } from '@ant-design/icons';

import {
  fetchCapacity,
  fetchInstanceLogs,
  fetchInstances,
  type CapacityTrend,
  type InstanceLog,
  type PlatformInstance,
  type PlatformInstances,
} from '../api';
import { EChart } from '../EChart';
import type { EChartsOption } from 'echarts';

function formatTime(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN');
}

function CapacityChart({ trend }: { trend: CapacityTrend }) {
  const series = trend.series;
  if (!series.length) {
    return <Typography.Text type="secondary">还没有容量样本。</Typography.Text>;
  }
  const labels = series.map((point) =>
    new Date(point.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
  );
  const option: EChartsOption = {
    color: ['#0e5f54', '#2563eb', '#d97706'],
    tooltip: { trigger: 'axis' },
    legend: { top: 0, data: ['CPU %', '内存 MB', '队列'] },
    grid: { left: 52, right: 58, top: 40, bottom: 32 },
    xAxis: {
      type: 'category',
      data: labels,
      boundaryGap: false,
      axisLabel: { color: '#64748b', interval: 'auto' },
      axisLine: { lineStyle: { color: '#e2e8f0' } },
    },
    yAxis: [
      {
        type: 'value',
        name: 'CPU %',
        max: 100,
        axisLabel: { color: '#64748b', formatter: '{value}%' },
        splitLine: { lineStyle: { color: '#eef2f7' } },
      },
      {
        type: 'value',
        name: '内存 / 队列',
        axisLabel: { color: '#64748b' },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: 'CPU %',
        type: 'line',
        smooth: true,
        showSymbol: false,
        data: series.map((point) => point.cpuPercent),
      },
      {
        name: '内存 MB',
        type: 'line',
        yAxisIndex: 1,
        smooth: true,
        showSymbol: false,
        data: series.map((point) => Math.round(point.memoryMb)),
      },
      {
        name: '队列',
        type: 'bar',
        yAxisIndex: 1,
        barMaxWidth: 12,
        data: series.map((point) => point.queueDepth),
      },
    ],
  };
  return <EChart option={option} height={300} />;
}

const LEVEL_COLORS: Record<string, string> = {
  debug: 'default',
  info: 'blue',
  warn: 'orange',
  error: 'red',
};

export function InstancesPage() {
  const [instances, setInstances] = useState<PlatformInstances | null>(null);
  const [capacity, setCapacity] = useState<CapacityTrend | null>(null);
  const [logs, setLogs] = useState<InstanceLog[]>([]);
  const [logTotal, setLogTotal] = useState(0);
  const [hours, setHours] = useState('24');
  const [level, setLevel] = useState('');
  const [instanceId, setInstanceId] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [logsLoading, setLogsLoading] = useState(false);
  const [error, setError] = useState('');

  const loadLogs = useCallback(
    async (filters: { level: string; instanceId: string; query: string }) => {
      setLogsLoading(true);
      try {
        const result = await fetchInstanceLogs({
          ...(filters.level ? { level: filters.level } : {}),
          ...(filters.instanceId ? { instanceId: filters.instanceId } : {}),
          ...(filters.query.trim() ? { query: filters.query.trim() } : {}),
        });
        setLogs(result.logs);
        setLogTotal(result.total);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setLogsLoading(false);
      }
    },
    [],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextInstances, nextCapacity] = await Promise.all([
        fetchInstances(),
        fetchCapacity(hours),
      ]);
      setInstances(nextInstances);
      setCapacity(nextCapacity);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, [hours]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadLogs({ level: '', instanceId: '', query: '' });
  }, [loadLogs]);

  const instanceOptions = useMemo(
    () => [
      { value: '', label: '全部实例' },
      ...(instances?.instances ?? []).map((instance) => ({
        value: instance.id,
        label: instance.id,
      })),
    ],
    [instances],
  );

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Flex align="flex-start" justify="space-between" gap={16} wrap>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            实例与容量
          </Typography.Title>
          <Typography.Text type="secondary">
            运行实例心跳、CPU/内存/队列容量趋势和跨实例日志。
          </Typography.Text>
        </div>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
          刷新
        </Button>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Row gutter={[16, 16]}>
        {[
          ['在线实例', `${instances?.totals.online ?? 0} / ${instances?.totals.total ?? 0}`],
          ['平均 CPU', `${(instances?.totals.averageCpuPercent ?? 0).toFixed(1)}%`],
          ['内存合计', `${Math.round(instances?.totals.memoryMb ?? 0)} MB`],
          ['队列深度', instances?.totals.queueDepth ?? 0],
          ['活跃运行', instances?.totals.activeRuns ?? 0],
          [
            '离线阈值',
            instances?.offlineAfterMs ? `${Math.round(instances.offlineAfterMs / 1000)} 秒` : '—',
          ],
        ].map(([label, value]) => (
          <Col xs={12} md={8} xl={4} key={String(label)}>
            <Card>
              <Statistic title={label} value={value} />
            </Card>
          </Col>
        ))}
      </Row>

      <Card
        title="运行实例"
        extra={
          <Typography.Text type="secondary">
            {instances?.generatedAt ? `更新于 ${formatTime(instances.generatedAt)}` : ''}
          </Typography.Text>
        }
      >
        <Table<PlatformInstance>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={instances?.instances ?? []}
          pagination={false}
          scroll={{ x: 980 }}
          columns={[
            {
              title: '实例',
              dataIndex: 'id',
              width: 220,
              render: (value: string) => <Typography.Text code>{value}</Typography.Text>,
            },
            {
              title: '角色 / 版本',
              width: 160,
              render: (_value, instance) => `${instance.role} · ${instance.version}`,
            },
            { title: '区域', dataIndex: 'region', width: 120 },
            {
              title: '状态',
              dataIndex: 'status',
              width: 100,
              render: (value: string) => (
                <Tag color={value === 'online' ? 'green' : 'red'}>
                  {value === 'online' ? '在线' : '离线'}
                </Tag>
              ),
            },
            {
              title: '最后心跳',
              dataIndex: 'lastHeartbeatAt',
              width: 170,
              render: (value: string) => formatTime(value),
            },
            {
              title: 'CPU',
              width: 90,
              render: (_value, instance) => `${instance.metrics.cpuPercent.toFixed(1)}%`,
            },
            {
              title: '内存 MB',
              width: 100,
              render: (_value, instance) => Math.round(instance.metrics.memoryMb),
            },
            {
              title: '队列',
              width: 90,
              render: (_value, instance) => instance.metrics.queueDepth,
            },
            {
              title: '运行中',
              width: 90,
              render: (_value, instance) => instance.metrics.activeRuns,
            },
          ]}
        />
      </Card>

      <Card
        title="容量趋势"
        extra={
          <Space>
            <Select
              value={hours}
              style={{ width: 120 }}
              onChange={setHours}
              options={[
                { value: '6', label: '6 小时' },
                { value: '24', label: '24 小时' },
                { value: '72', label: '3 天' },
                { value: '168', label: '7 天' },
              ]}
            />
            <Button icon={<ReloadOutlined />} onClick={() => void load()}>
              刷新
            </Button>
          </Space>
        }
      >
        <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
          {[
            ['窗口样本', capacity?.summary.samples ?? 0],
            ['实例数', capacity?.summary.instances ?? 0],
            ['平均 CPU', `${(capacity?.summary.averageCpuPercent ?? 0).toFixed(1)}%`],
            ['CPU 峰值', `${(capacity?.summary.maxCpuPercent ?? 0).toFixed(1)}%`],
            ['内存峰值', `${Math.round(capacity?.summary.maxMemoryMb ?? 0)} MB`],
            ['队列峰值', Math.round(capacity?.summary.maxQueueDepth ?? 0)],
          ].map(([label, value]) => (
            <Col xs={12} md={8} xl={4} key={String(label)}>
              <Card size="small">
                <Statistic title={label} value={value} />
              </Card>
            </Col>
          ))}
        </Row>
        {capacity ? <CapacityChart trend={capacity} /> : null}
      </Card>

      <Card
        title="跨实例日志"
        extra={
          <Typography.Text type="secondary">共 {logTotal} 条（最多显示 200 条）</Typography.Text>
        }
      >
        <Flex wrap gap={8} style={{ marginBottom: 12 }}>
          <Select
            value={level}
            style={{ width: 130 }}
            onChange={(value) => {
              setLevel(value);
              void loadLogs({ level: value, instanceId, query });
            }}
            options={[
              { value: '', label: '全部级别' },
              { value: 'debug', label: 'debug' },
              { value: 'info', label: 'info' },
              { value: 'warn', label: 'warn' },
              { value: 'error', label: 'error' },
            ]}
          />
          <Select
            value={instanceId}
            style={{ width: 220 }}
            onChange={(value) => {
              setInstanceId(value);
              void loadLogs({ level, instanceId: value, query });
            }}
            options={instanceOptions}
          />
          <Input.Search
            allowClear
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索日志内容"
            style={{ width: 240 }}
            onSearch={() => void loadLogs({ level, instanceId, query })}
          />
          <Button loading={logsLoading} onClick={() => void loadLogs({ level, instanceId, query })}>
            查询
          </Button>
        </Flex>
        <Table<InstanceLog>
          size="small"
          rowKey="id"
          loading={logsLoading}
          dataSource={logs}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          scroll={{ x: 900 }}
          columns={[
            {
              title: '时间',
              dataIndex: 'at',
              width: 170,
              render: (value: string) => formatTime(value),
            },
            {
              title: '实例',
              dataIndex: 'instanceId',
              width: 200,
              render: (value: string) => <Typography.Text code>{value}</Typography.Text>,
            },
            {
              title: '级别',
              dataIndex: 'level',
              width: 90,
              render: (value: string) => <Tag color={LEVEL_COLORS[value]}>{value}</Tag>,
            },
            { title: '内容', dataIndex: 'message' },
            {
              title: '字段',
              dataIndex: 'fields',
              width: 220,
              render: (value: Record<string, unknown>) => (
                <Typography.Text code ellipsis>
                  {JSON.stringify(value ?? {})}
                </Typography.Text>
              ),
            },
          ]}
        />
      </Card>
    </Space>
  );
}
