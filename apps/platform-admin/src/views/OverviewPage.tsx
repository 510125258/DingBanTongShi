import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Col,
  Descriptions,
  Flex,
  Row,
  Skeleton,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import { ReloadOutlined } from '@ant-design/icons';

import {
  exportBillingCsv,
  fetchAudit,
  fetchBackupSnapshot,
  fetchNativeBackup,
  fetchOverview,
  runBackupDrill,
  type NativeBackupStatus,
  type PlatformAuditEvent,
  type PlatformOverview,
} from '../api';

function formatTime(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN');
}

export function OverviewPage() {
  const { message } = AntdApp.useApp();
  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const [backup, setBackup] = useState<NativeBackupStatus | null>(null);
  const [audit, setAudit] = useState<PlatformAuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [backupBusy, setBackupBusy] = useState('');
  const [drill, setDrill] = useState<{
    ok: boolean;
    durationMs: number;
    counts?: { tenants?: number; users?: number; artifacts?: number };
    mismatches?: string[];
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextOverview, nextBackup, nextAudit] = await Promise.all([
        fetchOverview(),
        fetchNativeBackup(),
        fetchAudit(),
      ]);
      setOverview(nextOverview);
      setBackup(nextBackup);
      setAudit(nextAudit);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const stats = [
    { label: '企业', value: overview?.tenants ?? 0 },
    { label: '活跃企业', value: overview?.activeTenants ?? 0 },
    { label: '设备', value: overview?.devices ?? 0 },
    { label: '有效许可证', value: overview?.activeLicenses ?? 0 },
    { label: '运行摘要', value: overview?.runs ?? 0 },
    { label: '失败运行', value: overview?.failedRuns ?? 0 },
    {
      label: '7 天成功率',
      value:
        typeof overview?.successRate7d === 'number'
          ? `${(overview.successRate7d * 100).toFixed(2)}%`
          : '—',
    },
    { label: '客户端会话（7 天）', value: overview?.clientSessions7d ?? 0 },
    {
      label: '崩溃会话率（7 天）',
      value:
        typeof overview?.crashRate === 'number' ? `${(overview.crashRate * 100).toFixed(2)}%` : '—',
    },
  ];

  const backupAge =
    backup?.ageSeconds === null || backup?.ageSeconds === undefined
      ? '—'
      : `${Math.max(0, Math.round(backup.ageSeconds / 60))} 分钟`;

  async function exportBackup(): Promise<void> {
    setBackupBusy('backup');
    try {
      const payload = await fetchBackupSnapshot();
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `dingbantongshi-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      message.success('平台备份已导出');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBackupBusy('');
    }
  }

  async function exportBilling(): Promise<void> {
    setBackupBusy('billing');
    try {
      const blob = await exportBillingCsv();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `dingbantongshi-billing-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      message.success('计费数据已导出');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBackupBusy('');
    }
  }

  async function runDrill(): Promise<void> {
    setBackupBusy('drill');
    setDrill(null);
    try {
      const report = await runBackupDrill();
      setDrill(report);
      message.success(report.ok ? '灾备演练通过' : '灾备演练失败');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBackupBusy('');
    }
  }

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Flex align="flex-start" justify="space-between" gap={16} wrap>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            平台概览
          </Typography.Title>
          <Typography.Text type="secondary">企业租户、许可证、运行质量和灾备状态。</Typography.Text>
        </div>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
          刷新
        </Button>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      {loading && !overview ? (
        <Card>
          <Skeleton active />
        </Card>
      ) : (
        <>
          <Row gutter={[16, 16]}>
            {stats.map((item) => (
              <Col xs={24} md={8} key={item.label}>
                <Card>
                  <Statistic title={item.label} value={item.value} />
                </Card>
              </Col>
            ))}
          </Row>

          <Card
            title="平台备份"
            extra={
              <Space wrap>
                <Button loading={backupBusy === 'drill'} onClick={() => void runDrill()}>
                  灾备演练
                </Button>
                <Button loading={backupBusy === 'billing'} onClick={() => void exportBilling()}>
                  导出计费
                </Button>
                <Button loading={backupBusy === 'backup'} onClick={() => void exportBackup()}>
                  导出备份
                </Button>
              </Space>
            }
          >
            <Typography.Paragraph type="secondary">
              导出包含租户、用户、许可证和审计的完整快照，文件含敏感数据，请加密保存。
              灾备演练会在内存中恢复快照并校验条目数量。
            </Typography.Paragraph>
            {drill ? (
              <Alert
                type={drill.ok ? 'success' : 'error'}
                showIcon
                title={`${drill.ok ? '演练通过' : '演练失败'} · ${drill.durationMs} ms`}
                description={`租户 ${drill.counts?.tenants ?? 0} · 用户 ${
                  drill.counts?.users ?? 0
                } · 证据 ${drill.counts?.artifacts ?? 0}${
                  drill.mismatches?.length ? ` · 不一致：${drill.mismatches.join(', ')}` : ''
                }`}
              />
            ) : null}
          </Card>

          <Card title="PostgreSQL 原生备份">
            {!backup ? (
              <Skeleton active paragraph={{ rows: 2 }} />
            ) : !backup.configured ? (
              <Typography.Text type="secondary">
                当前使用文件存储。配置 DATABASE_URL 后可使用 pg_dump / pg_restore 原生备份。
              </Typography.Text>
            ) : (
              <Descriptions
                column={4}
                size="small"
                items={[
                  {
                    key: 'rpo',
                    label: 'RPO 状态',
                    children: (
                      <Tag color={backup.withinRpo === false ? 'red' : 'green'}>
                        {backup.withinRpo === null || backup.withinRpo === undefined
                          ? '—'
                          : backup.withinRpo
                            ? '达标'
                            : '超出'}
                      </Tag>
                    ),
                  },
                  { key: 'age', label: '上次备份距今', children: backupAge },
                  { key: 'count', label: '备份数量', children: backup.count ?? 0 },
                  {
                    key: 'rto',
                    label: 'RTO 目标',
                    children: `${backup.targets?.rtoMinutes ?? '—'} 分钟`,
                  },
                ]}
              />
            )}
          </Card>

          <Card title="最近平台审计">
            <Table<PlatformAuditEvent>
              size="small"
              rowKey="id"
              pagination={false}
              dataSource={audit.slice(0, 8)}
              columns={[
                {
                  title: '时间',
                  dataIndex: 'createdAt',
                  width: 160,
                  render: (value: string) => formatTime(value),
                },
                { title: '操作人', dataIndex: 'actor', width: 180 },
                { title: '动作', dataIndex: 'action' },
                { title: '对象', dataIndex: 'target' },
              ]}
            />
          </Card>
        </>
      )}
    </Space>
  );
}
