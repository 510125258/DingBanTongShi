import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Flex,
  Popconfirm,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { ReloadOutlined } from '@ant-design/icons';

import { approveDevice, fetchDevices, unbindDevice, type OrgDevice } from '../api';

function formatTime(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN');
}

function statusTag(value: string) {
  if (value === 'approved') return <Tag color="green">已批准</Tag>;
  if (value === 'pending') return <Tag color="orange">待审批</Tag>;
  if (value === 'blocked') return <Tag color="red">已停用</Tag>;
  return <Tag>{value}</Tag>;
}

export function DevicesPage() {
  const { message } = AntdApp.useApp();
  const [devices, setDevices] = useState<OrgDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setDevices(await fetchDevices());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function approve(device: OrgDevice): Promise<void> {
    setBusy(device.id);
    try {
      await approveDevice(device.id);
      message.success(`已批准 ${device.name}`);
      await load();
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  }

  async function unbind(device: OrgDevice): Promise<void> {
    setBusy(device.id);
    try {
      await unbindDevice(device.id);
      message.success(`已解绑 ${device.name}`);
      await load();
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
            设备管理
          </Typography.Title>
          <Typography.Text type="secondary">审批企业设备、查看激活状态并解除绑定。</Typography.Text>
        </div>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
          刷新
        </Button>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card>
        <Table<OrgDevice>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={devices}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          scroll={{ x: 820 }}
          columns={[
            {
              title: '设备',
              dataIndex: 'name',
              render: (value: string, device) => (
                <Flex vertical gap={2}>
                  <Typography.Text strong>{value}</Typography.Text>
                  <Typography.Text type="secondary">{device.id}</Typography.Text>
                </Flex>
              ),
            },
            {
              title: '状态',
              dataIndex: 'status',
              width: 110,
              render: (value: string) => statusTag(value),
            },
            {
              title: '版本',
              dataIndex: 'version',
              width: 100,
              render: (value: string | undefined) => value || '—',
            },
            {
              title: '最后在线',
              dataIndex: 'lastSeenAt',
              width: 170,
              render: (value: string | null) => formatTime(value),
            },
            {
              title: '激活时间',
              dataIndex: 'createdAt',
              width: 170,
              render: (value: string | undefined) => formatTime(value),
            },
            {
              title: '操作',
              width: 180,
              render: (_value, device) => (
                <Space size={6}>
                  {device.status === 'pending' ? (
                    <Button
                      type="primary"
                      size="small"
                      loading={busy === device.id}
                      onClick={() => void approve(device)}
                    >
                      批准
                    </Button>
                  ) : null}
                  <Popconfirm
                    title={`解绑「${device.name}」？`}
                    description="解绑后该设备需要重新激活。"
                    okText="解绑"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => void unbind(device)}
                  >
                    <Button danger size="small" loading={busy === device.id}>
                      解绑
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Card>
    </Space>
  );
}
