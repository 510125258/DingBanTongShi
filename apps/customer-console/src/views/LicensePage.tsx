import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Flex,
  Progress,
  Row,
  Skeleton,
  Space,
  Statistic,
  Tag,
  Typography,
} from 'antd';
import { ReloadOutlined } from '@ant-design/icons';

import { fetchOverview, fetchUsage, type OrgOverview, type OrgUsage } from '../api';

function formatTime(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN');
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  return `${(value / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

function stateLabel(value: string | undefined): string {
  if (value === 'active') return '正常';
  if (value === 'expired') return '已过期';
  if (value === 'grace') return '宽限期';
  return value ?? '—';
}

export function LicensePage() {
  const [overview, setOverview] = useState<OrgOverview | null>(null);
  const [usage, setUsage] = useState<OrgUsage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextOverview, nextUsage] = await Promise.all([fetchOverview(), fetchUsage()]);
      setOverview(nextOverview);
      setUsage(nextUsage);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const license = overview?.license ?? null;
  const seatPercent =
    license && license.seats > 0 && usage
      ? Math.min(100, Math.round((usage.seatsUsed / license.seats) * 100))
      : 0;
  const storagePercent =
    usage && usage.storageQuotaBytes > 0
      ? Math.min(100, Math.round((usage.storageBytes / usage.storageQuotaBytes) * 100))
      : 0;

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Flex align="flex-start" justify="space-between" gap={16} wrap>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            许可证
          </Typography.Title>
          <Typography.Text type="secondary">
            套餐、席位、到期时间和授权用量。许可证由平台运营后台签发。
          </Typography.Text>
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
      ) : !license ? (
        <Card>
          <Typography.Text type="secondary">当前企业还没有许可证。</Typography.Text>
        </Card>
      ) : (
        <>
          <Row gutter={[16, 16]}>
            <Col xs={24} md={12} xl={6}>
              <Card>
                <Statistic title="套餐" value={license.plan} />
              </Card>
            </Col>
            <Col xs={24} md={12} xl={6}>
              <Card>
                <Statistic title="席位" value={`${usage?.seatsUsed ?? 0} / ${license.seats}`} />
              </Card>
            </Col>
            <Col xs={24} md={12} xl={6}>
              <Card>
                <Statistic title="授权设备" value={overview?.devices ?? 0} suffix="台" />
              </Card>
            </Col>
            <Col xs={24} md={12} xl={6}>
              <Card>
                <Statistic title="到期时间" value={formatTime(license.expiresAt)} />
              </Card>
            </Col>
          </Row>

          <Row gutter={[16, 16]}>
            <Col xs={24} xl={12}>
              <Card
                title="许可证信息"
                extra={
                  <Tag color={license.state === 'active' ? 'green' : 'orange'}>
                    {stateLabel(license.state)}
                  </Tag>
                }
              >
                <Descriptions
                  column={2}
                  size="small"
                  items={[
                    { key: 'plan', label: '套餐', children: license.plan },
                    { key: 'grace', label: '宽限期', children: `${license.graceDays} 天` },
                    {
                      key: 'expires',
                      label: '到期时间',
                      children: formatTime(license.expiresAt),
                    },
                    {
                      key: 'state',
                      label: '状态',
                      children: stateLabel(license.state),
                    },
                  ]}
                />
              </Card>
            </Col>
            <Col xs={24} xl={12}>
              <Card title="用量">
                <Space orientation="vertical" size={16} style={{ width: '100%' }}>
                  <div>
                    <Flex justify="space-between">
                      <Typography.Text type="secondary">席位使用</Typography.Text>
                      <Typography.Text>
                        {usage?.seatsUsed ?? 0} / {license.seats} · {seatPercent}%
                      </Typography.Text>
                    </Flex>
                    <Progress
                      percent={seatPercent}
                      strokeColor={seatPercent >= 90 ? '#d97706' : '#0e5f54'}
                    />
                  </div>
                  <div>
                    <Flex justify="space-between">
                      <Typography.Text type="secondary">证据存储</Typography.Text>
                      <Typography.Text>
                        {formatBytes(usage?.storageBytes ?? 0)}
                        {usage && usage.storageQuotaBytes > 0
                          ? ` / ${formatBytes(usage.storageQuotaBytes)}`
                          : ' / 不限'}
                      </Typography.Text>
                    </Flex>
                    {usage && usage.storageQuotaBytes > 0 ? (
                      <Progress percent={storagePercent} showInfo={false} />
                    ) : null}
                  </div>
                  <Flex justify="space-between">
                    <Typography.Text type="secondary">本月运行</Typography.Text>
                    <Typography.Text>
                      {usage?.runsThisMonth ?? 0}
                      {usage && usage.monthlyRunQuota > 0
                        ? ` / ${usage.monthlyRunQuota}`
                        : ' / 不限'}
                    </Typography.Text>
                  </Flex>
                  <Flex justify="space-between">
                    <Typography.Text type="secondary">预估成本</Typography.Text>
                    <Typography.Text>
                      {(usage?.estimatedMonthlyCost ?? 0).toFixed(2)} {usage?.currency ?? 'CNY'}/月
                    </Typography.Text>
                  </Flex>
                </Space>
              </Card>
            </Col>
          </Row>
        </>
      )}
    </Space>
  );
}
