import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Space, Table, Typography } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';

import { fetchSchedulerLocks, type OrgSchedulerLock } from '../api';

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN');
}

export function SchedulerPage() {
  const [locks, setLocks] = useState<OrgSchedulerLock[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setLocks(await fetchSchedulerLocks());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <div>
        <Typography.Title level={3} style={{ margin: 0 }}>
          调度锁
        </Typography.Title>
        <Typography.Text type="secondary">
          查看当前被机器人占用的队列调度锁和过期时间。
        </Typography.Text>
      </div>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card
        extra={
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
        }
      >
        <Table<OrgSchedulerLock>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={locks}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          columns={[
            {
              title: '锁键',
              dataIndex: 'key',
              render: (value: string) => <Typography.Text code>{value}</Typography.Text>,
            },
            { title: '持有者', dataIndex: 'ownerId', width: 220 },
            {
              title: '获取时间',
              dataIndex: 'acquiredAt',
              width: 170,
              render: (value: string) => formatTime(value),
            },
            {
              title: '过期时间',
              dataIndex: 'expiresAt',
              width: 170,
              render: (value: string) => formatTime(value),
            },
            {
              title: '更新时间',
              dataIndex: 'updatedAt',
              width: 170,
              render: (value: string) => formatTime(value),
            },
          ]}
        />
      </Card>
    </Space>
  );
}
