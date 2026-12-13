import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, App as AntdApp, Button, Card, Flex, Input, Space, Table, Typography } from 'antd';
import { DownloadOutlined, ReloadOutlined } from '@ant-design/icons';

import { downloadAuditCsv, fetchAudit, type OrgAuditEvent } from '../api';

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN');
}

export function AuditPage() {
  const { message } = AntdApp.useApp();
  const [events, setEvents] = useState<OrgAuditEvent[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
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

  async function exportCsv(): Promise<void> {
    setExporting(true);
    try {
      const blob = await downloadAuditCsv();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `dingbantongshi-audit-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      message.success('审计日志已导出');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setExporting(false);
    }
  }

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Flex align="flex-start" justify="space-between" gap={16} wrap>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            审计日志
          </Typography.Title>
          <Typography.Text type="secondary">
            企业成员、设备、队列、发布和管理员操作记录。
          </Typography.Text>
        </div>
        <Space>
          <Input.Search
            allowClear
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索操作人、动作或对象"
            style={{ width: 260 }}
          />
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
          <Button icon={<DownloadOutlined />} loading={exporting} onClick={() => void exportCsv()}>
            导出 CSV
          </Button>
        </Space>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card>
        <Table<OrgAuditEvent>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={visible}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          scroll={{ x: 900 }}
          expandable={{
            expandedRowRender: (event) => (
              <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
                {JSON.stringify(event.details ?? {}, null, 2)}
              </pre>
            ),
          }}
          columns={[
            {
              title: '时间',
              dataIndex: 'createdAt',
              width: 170,
              render: (value: string) => formatTime(value),
            },
            { title: '操作人', dataIndex: 'actor', width: 190 },
            { title: '动作', dataIndex: 'action', width: 220 },
            { title: '对象', dataIndex: 'target' },
          ]}
        />
      </Card>
    </Space>
  );
}
