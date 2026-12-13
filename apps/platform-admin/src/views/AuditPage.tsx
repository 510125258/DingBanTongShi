import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Flex, Input, Space, Table, Typography } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';

import { fetchAudit, type PlatformAuditEvent } from '../api';

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN');
}

export function AuditPage() {
  const [events, setEvents] = useState<PlatformAuditEvent[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setEvents(await fetchAudit());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) {
      return events;
    }
    return events.filter((event) =>
      [event.actor, event.action, event.target].join(' ').toLowerCase().includes(keyword),
    );
  }, [events, query]);

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Flex align="flex-start" justify="space-between" gap={16} wrap>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            平台审计
          </Typography.Title>
          <Typography.Text type="secondary">
            平台管理员对租户、许可证、设备、内容和市场的操作记录。
          </Typography.Text>
        </div>
        <Space>
          <Input.Search
            allowClear
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索操作者、动作或对象"
            style={{ width: 280 }}
          />
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
        </Space>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card>
        <Table<PlatformAuditEvent>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={visible}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          scroll={{ x: 980 }}
          expandable={{
            expandedRowRender: (event) => (
              <pre className="admin-json">{JSON.stringify(event.details ?? {}, null, 2)}</pre>
            ),
          }}
          columns={[
            {
              title: '时间',
              dataIndex: 'createdAt',
              width: 170,
              render: (value: string) => formatTime(value),
            },
            { title: '操作者', dataIndex: 'actor', width: 200 },
            { title: '动作', dataIndex: 'action', width: 220 },
            { title: '对象', dataIndex: 'target' },
          ]}
        />
      </Card>
    </Space>
  );
}
