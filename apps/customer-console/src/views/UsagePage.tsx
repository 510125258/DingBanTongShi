import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Progress,
  Row,
  Skeleton,
  Space,
  Statistic,
  Typography,
} from 'antd';
import { ReloadOutlined } from '@ant-design/icons';

import { fetchUsage, type OrgUsage } from '../api';

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  return `${(value / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

export function UsagePage() {
  const [usage, setUsage] = useState<OrgUsage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setUsage(await fetchUsage());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runPercent =
    usage && usage.monthlyRunQuota > 0
      ? Math.min(100, Math.round((usage.runsThisMonth / usage.monthlyRunQuota) * 100))
      : 0;
  const storagePercent =
    usage && usage.storageQuotaBytes > 0
      ? Math.min(100, Math.round((usage.storageBytes / usage.storageQuotaBytes) * 100))
      : 0;

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <div>
        <Typography.Title level={3} style={{ margin: 0 }}>
          用量与配额
        </Typography.Title>
        <Typography.Text type="secondary">运行、证据存储、接口限额和预估成本。</Typography.Text>
      </div>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      {loading && !usage ? (
        <Card>
          <Skeleton active />
        </Card>
      ) : usage ? (
        <>
          <Row gutter={[16, 16]}>
            {[
              ['本月运行', usage.runsThisMonth],
              ['席位', `${usage.seatsUsed} / ${usage.seats}`],
              ['API 限额', `${usage.apiRateLimitPerMinute}/min`],
              ['预估成本', `${usage.estimatedMonthlyCost.toFixed(2)} ${usage.currency ?? 'CNY'}`],
            ].map(([label, value]) => (
              <Col xs={12} xl={6} key={String(label)}>
                <Card>
                  <Statistic title={label} value={value} />
                </Card>
              </Col>
            ))}
          </Row>

          <Card
            title="配额使用"
            extra={
              <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
                刷新
              </Button>
            }
          >
            <Space orientation="vertical" size={20} style={{ width: '100%' }}>
              <div>
                <Typography.Text type="secondary">
                  本月运行 {usage.runsThisMonth}
                  {usage.monthlyRunQuota > 0 ? ` / ${usage.monthlyRunQuota}` : ' / 不限'}
                </Typography.Text>
                {usage.monthlyRunQuota > 0 ? <Progress percent={runPercent} /> : null}
              </div>
              <div>
                <Typography.Text type="secondary">
                  证据存储 {formatBytes(usage.storageBytes)}
                  {usage.storageQuotaBytes > 0
                    ? ` / ${formatBytes(usage.storageQuotaBytes)}`
                    : ' / 不限'}
                </Typography.Text>
                {usage.storageQuotaBytes > 0 ? <Progress percent={storagePercent} /> : null}
              </div>
            </Space>
          </Card>
        </>
      ) : null}
    </Space>
  );
}
