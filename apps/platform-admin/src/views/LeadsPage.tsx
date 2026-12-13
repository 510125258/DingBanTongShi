import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Flex, Space, Table, Tag, Typography } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';

import { fetchDownloads, fetchLeads, type DownloadEvent, type PlatformLead } from '../api';

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN');
}

export function LeadsPage() {
  const [leads, setLeads] = useState<PlatformLead[]>([]);
  const [downloads, setDownloads] = useState<DownloadEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextLeads, nextDownloads] = await Promise.all([fetchLeads(), fetchDownloads()]);
      setLeads(nextLeads);
      setDownloads(nextDownloads);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const sources = useMemo(() => {
    const counts = new Map<string, number>();
    for (const event of downloads) {
      const key = event.utmSource || 'direct';
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()].sort((left, right) => right[1] - left[1]);
  }, [downloads]);

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Flex align="flex-start" justify="space-between" gap={16} wrap>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            线索与下载
          </Typography.Title>
          <Typography.Text type="secondary">官网线索、下载点击和来源统计。</Typography.Text>
        </div>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
          刷新
        </Button>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card
        title="下载事件"
        extra={
          <Space wrap>
            <Tag color="blue">共 {downloads.length} 次</Tag>
            {sources.slice(0, 4).map(([source, count]) => (
              <Tag key={source}>
                {source} {count}
              </Tag>
            ))}
          </Space>
        }
      >
        <Table<DownloadEvent>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={downloads}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          scroll={{ x: 900 }}
          columns={[
            {
              title: '时间',
              dataIndex: 'createdAt',
              width: 170,
              render: (value: string) => formatTime(value),
            },
            { title: '版本', dataIndex: 'version', width: 100 },
            {
              title: '来源页',
              dataIndex: 'sourcePage',
              width: 220,
              render: (value: string) => <Typography.Text code>{value}</Typography.Text>,
            },
            { title: '按钮', dataIndex: 'source', width: 140 },
            {
              title: 'UTM',
              dataIndex: 'utmSource',
              width: 140,
              render: (value: string | null | undefined) => value || 'direct',
            },
            {
              title: 'Referrer',
              dataIndex: 'referrer',
              render: (value: string | null | undefined) => value || '—',
            },
          ]}
        />
      </Card>

      <Card title="线索">
        <Table<PlatformLead>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={leads}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          scroll={{ x: 1000 }}
          columns={[
            {
              title: '时间',
              dataIndex: 'createdAt',
              width: 170,
              render: (value: string) => formatTime(value),
            },
            { title: '称呼', dataIndex: 'name', width: 130 },
            { title: '邮箱', dataIndex: 'email', width: 220 },
            {
              title: '公司',
              dataIndex: 'company',
              width: 180,
              render: (value: string | undefined) => value || '—',
            },
            {
              title: '来源页',
              dataIndex: 'sourcePage',
              width: 200,
              render: (value: string) => <Typography.Text code>{value}</Typography.Text>,
            },
            {
              title: '留言',
              dataIndex: 'message',
              render: (value: string | undefined) => value || '—',
            },
          ]}
        />
      </Card>
    </Space>
  );
}
