import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Empty,
  Flex,
  List,
  Progress,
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
  fetchAudit,
  fetchDevices,
  fetchOverview,
  fetchUsage,
  type OrgAuditEvent,
  type OrgDevice,
  type OrgOverview,
  type OrgUsage,
  type Session,
} from '../api';

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function formatTime(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN');
}

function licenseStateLabel(value: string | undefined): string {
  if (value === 'active') return '正常';
  if (value === 'expired') return '已过期';
  if (value === 'grace') return '宽限期';
  return value ?? '—';
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  return `${(value / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

export function OverviewPage({ session }: { session: Session }) {
  const [overview, setOverview] = useState<OrgOverview | null>(null);
  const [usage, setUsage] = useState<OrgUsage | null>(null);
  const [devices, setDevices] = useState<OrgDevice[]>([]);
  const [audit, setAudit] = useState<OrgAuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextOverview, nextUsage, nextDevices, nextAudit] = await Promise.all([
        fetchOverview(),
        fetchUsage(),
        fetchDevices(),
        fetchAudit(),
      ]);
      setOverview(nextOverview);
      setUsage(nextUsage);
      setDevices(nextDevices);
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

  const successRate =
    overview && overview.runs > 0 ? (overview.runs - overview.failedRuns) / overview.runs : null;
  const pendingDevices = devices.filter((device) => device.status === 'pending');
  const license = overview?.license ?? null;
  const seatPercent =
    license && license.seats > 0 && usage
      ? Math.min(100, Math.round((usage.seatsUsed / license.seats) * 100))
      : 0;
  const storagePercent =
    usage && usage.storageQuotaBytes > 0
      ? Math.min(100, Math.round((usage.storageBytes / usage.storageQuotaBytes) * 100))
      : 0;
  const runPercent =
    usage && usage.monthlyRunQuota > 0
      ? Math.min(100, Math.round((usage.runsThisMonth / usage.monthlyRunQuota) * 100))
      : 0;

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Flex align="flex-start" justify="space-between" gap={16} wrap>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            企业概览
          </Typography.Title>
          <Typography.Text type="secondary">
            {session.tenant.name} 的成员、设备、运行与用量概况。
          </Typography.Text>
        </div>
        <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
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
            <Col xs={24} md={12} xl={6}>
              <Card>
                <Statistic title="成员" value={overview?.members ?? 0} />
              </Card>
            </Col>
            <Col xs={24} md={12} xl={6}>
              <Card>
                <Statistic title="设备" value={overview?.devices ?? 0} />
                {overview?.pendingDevices ? (
                  <Tag color="orange" style={{ marginTop: 8 }}>
                    {overview.pendingDevices} 台待审批
                  </Tag>
                ) : null}
              </Card>
            </Col>
            <Col xs={24} md={12} xl={6}>
              <Card>
                <Statistic title="运行摘要" value={overview?.runs ?? 0} />
                {overview?.failedRuns ? (
                  <Typography.Text type="danger" style={{ fontSize: 12 }}>
                    {overview.failedRuns} 次失败
                  </Typography.Text>
                ) : null}
              </Card>
            </Col>
            <Col xs={24} md={12} xl={6}>
              <Card>
                <Statistic
                  title="运行成功率"
                  value={successRate === null ? '—' : percent(successRate)}
                />
              </Card>
            </Col>
          </Row>

          <Row gutter={[16, 16]}>
            <Col xs={24} xl={12}>
              <Card
                title="许可证"
                extra={
                  <Tag color={license?.state === 'active' ? 'green' : 'orange'}>
                    {licenseStateLabel(license?.state)}
                  </Tag>
                }
              >
                {license ? (
                  <Descriptions
                    column={2}
                    size="small"
                    items={[
                      { key: 'plan', label: '套餐', children: license.plan },
                      {
                        key: 'seats',
                        label: '席位',
                        children: `${usage?.seatsUsed ?? 0} / ${license.seats}`,
                      },
                      {
                        key: 'expires',
                        label: '到期时间',
                        children: formatTime(license.expiresAt),
                      },
                      {
                        key: 'grace',
                        label: '宽限期',
                        children: `${license.graceDays} 天`,
                      },
                    ]}
                  />
                ) : (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无许可证" />
                )}
                {license ? (
                  <Progress
                    percent={seatPercent}
                    size="small"
                    strokeColor={seatPercent >= 90 ? '#d97706' : '#0e5f54'}
                    status={seatPercent >= 100 ? 'exception' : 'normal'}
                  />
                ) : null}
              </Card>
            </Col>
            <Col xs={24} xl={12}>
              <Card title="用量与配额">
                {usage ? (
                  <Space orientation="vertical" size={12} style={{ width: '100%' }}>
                    <div>
                      <Flex justify="space-between">
                        <Typography.Text type="secondary">本月运行</Typography.Text>
                        <Typography.Text>
                          {usage.runsThisMonth}
                          {usage.monthlyRunQuota > 0 ? ` / ${usage.monthlyRunQuota}` : ' / 不限'}
                        </Typography.Text>
                      </Flex>
                      {usage.monthlyRunQuota > 0 ? (
                        <Progress percent={runPercent} size="small" showInfo={false} />
                      ) : null}
                    </div>
                    <div>
                      <Flex justify="space-between">
                        <Typography.Text type="secondary">证据存储</Typography.Text>
                        <Typography.Text>
                          {formatBytes(usage.storageBytes)}
                          {usage.storageQuotaBytes > 0
                            ? ` / ${formatBytes(usage.storageQuotaBytes)}`
                            : ' / 不限'}
                        </Typography.Text>
                      </Flex>
                      {usage.storageQuotaBytes > 0 ? (
                        <Progress percent={storagePercent} size="small" showInfo={false} />
                      ) : null}
                    </div>
                    <Flex justify="space-between">
                      <Typography.Text type="secondary">API 限额</Typography.Text>
                      <Typography.Text>{usage.apiRateLimitPerMinute} 次/分钟</Typography.Text>
                    </Flex>
                    <Flex justify="space-between">
                      <Typography.Text type="secondary">预估成本</Typography.Text>
                      <Typography.Text>
                        {usage.estimatedMonthlyCost.toFixed(2)} {usage.currency ?? 'CNY'}/月
                      </Typography.Text>
                    </Flex>
                  </Space>
                ) : (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无用量数据" />
                )}
              </Card>
            </Col>
          </Row>

          <Row gutter={[16, 16]}>
            <Col span={24}>
              <Card title="待审批设备">
                {pendingDevices.length === 0 ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有待审批设备" />
                ) : (
                  <List
                    size="small"
                    dataSource={pendingDevices.slice(0, 6)}
                    renderItem={(device) => (
                      <List.Item
                        extra={
                          <Typography.Text type="secondary">
                            {formatTime(device.createdAt)}
                          </Typography.Text>
                        }
                      >
                        <List.Item.Meta
                          title={device.name}
                          description={device.platform ?? device.id}
                        />
                      </List.Item>
                    )}
                  />
                )}
              </Card>
            </Col>
            <Col span={24}>
              <Card title="最近动态">
                {audit.length === 0 ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无审计记录" />
                ) : (
                  <Table<OrgAuditEvent>
                    size="small"
                    rowKey="id"
                    pagination={false}
                    dataSource={audit.slice(0, 6)}
                    columns={[
                      {
                        title: '时间',
                        dataIndex: 'createdAt',
                        width: 150,
                        render: (value: string) => formatTime(value),
                      },
                      { title: '操作人', dataIndex: 'actor', width: 140 },
                      { title: '动作', dataIndex: 'action' },
                      { title: '对象', dataIndex: 'target' },
                    ]}
                  />
                )}
              </Card>
            </Col>
          </Row>
        </>
      )}
    </Space>
  );
}
