import { useCallback, useEffect, useState } from 'react';
import { Alert, App as AntdApp, Button, Card, Flex, Space, Table, Tag, Typography } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';

import { fetchRemoteSessions, remoteSessionAction, type OrgRemoteSession } from '../api';

function formatTime(value: string | null): string {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN');
}

export function RemoteSessionsPage() {
  const { message } = AntdApp.useApp();
  const [sessions, setSessions] = useState<OrgRemoteSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setSessions(await fetchRemoteSessions());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(session: OrgRemoteSession, action: 'approve' | 'end'): Promise<void> {
    setBusy(session.id);
    try {
      await remoteSessionAction(session.id, action);
      await load();
      message.success(action === 'approve' ? '远程会话已批准' : '远程会话已结束');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  }

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Flex align="flex-start" justify="space-between" gap={16} wrap>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            远程会话
          </Typography.Title>
          <Typography.Text type="secondary">
            审批和结束机器人远程会话；不包含实时桌面画面。
          </Typography.Text>
        </div>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
          刷新
        </Button>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card>
        <Table<OrgRemoteSession>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={sessions}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          columns={[
            { title: '机器人', dataIndex: 'robotId', width: 200 },
            { title: '申请人', dataIndex: 'requestedBy', width: 190 },
            {
              title: '状态',
              dataIndex: 'status',
              width: 100,
              render: (value: string) => (
                <Tag
                  color={
                    value === 'approved'
                      ? 'green'
                      : value === 'pending'
                        ? 'orange'
                        : value === 'ended'
                          ? 'default'
                          : 'red'
                  }
                >
                  {value === 'approved'
                    ? '已批准'
                    : value === 'pending'
                      ? '待审批'
                      : value === 'ended'
                        ? '已结束'
                        : '已过期'}
                </Tag>
              ),
            },
            { title: '原因', dataIndex: 'reason' },
            {
              title: '申请时间',
              dataIndex: 'createdAt',
              width: 170,
              render: (value: string) => formatTime(value),
            },
            {
              title: '到期时间',
              dataIndex: 'expiresAt',
              width: 170,
              render: (value: string | null) => formatTime(value),
            },
            {
              title: '操作',
              width: 150,
              render: (_value, session) => (
                <Space size={6}>
                  {session.status === 'pending' ? (
                    <Button
                      type="primary"
                      size="small"
                      loading={busy === session.id}
                      onClick={() => void act(session, 'approve')}
                    >
                      批准
                    </Button>
                  ) : null}
                  {session.status === 'approved' ? (
                    <Button
                      danger
                      size="small"
                      loading={busy === session.id}
                      onClick={() => void act(session, 'end')}
                    >
                      结束
                    </Button>
                  ) : null}
                </Space>
              ),
            },
          ]}
        />
      </Card>
    </Space>
  );
}
