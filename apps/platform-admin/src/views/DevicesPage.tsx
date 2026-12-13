import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Flex,
  Input,
  Popconfirm,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { ReloadOutlined } from '@ant-design/icons';

import {
  fetchDevices,
  fetchTenants,
  forceUnbindDevice,
  type PlatformDevice,
  type PlatformTenant,
} from '../api';

function formatTime(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN');
}

export function DevicesPage() {
  const { message } = AntdApp.useApp();
  const [devices, setDevices] = useState<PlatformDevice[]>([]);
  const [tenants, setTenants] = useState<PlatformTenant[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextDevices, nextTenants] = await Promise.all([fetchDevices(), fetchTenants()]);
      setDevices(nextDevices);
      setTenants(nextTenants);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const tenantName = (tenantId: string) =>
    tenants.find((tenant) => tenant.id === tenantId)?.name ?? tenantId;

  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) {
      return devices;
    }
    return devices.filter((device) =>
      [device.name, device.id, tenantName(device.tenantId)]
        .join(' ')
        .toLowerCase()
        .includes(keyword),
    );
  }, [devices, query, tenants]);

  async function unbind(device: PlatformDevice): Promise<void> {
    setBusy(device.id);
    try {
      await forceUnbindDevice(device.id);
      await load();
      message.success(`已强制解绑 ${device.name}`);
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
            设备
          </Typography.Title>
          <Typography.Text type="secondary">
            查看全平台设备、版本和激活状态，必要时强制解绑。
          </Typography.Text>
        </div>
        <Space>
          <Input.Search
            allowClear
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索设备或企业"
            style={{ width: 240 }}
          />
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
        </Space>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card>
        <Table<PlatformDevice>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={visible}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          scroll={{ x: 980 }}
          columns={[
            {
              title: '设备',
              dataIndex: 'name',
              width: 220,
              render: (value: string, device) => (
                <Flex vertical gap={2}>
                  <Typography.Text strong>{value}</Typography.Text>
                  <Typography.Text type="secondary">{device.id}</Typography.Text>
                </Flex>
              ),
            },
            {
              title: '企业',
              dataIndex: 'tenantId',
              width: 180,
              render: (value: string) => tenantName(value),
            },
            { title: '版本', dataIndex: 'version', width: 100 },
            {
              title: '状态',
              dataIndex: 'status',
              width: 110,
              render: (value: string) => (
                <Tag
                  color={
                    value === 'approved'
                      ? 'green'
                      : value === 'pending'
                        ? 'orange'
                        : value === 'blocked'
                          ? 'red'
                          : 'default'
                  }
                >
                  {value === 'approved'
                    ? '已批准'
                    : value === 'pending'
                      ? '待审批'
                      : value === 'blocked'
                        ? '已停用'
                        : value}
                </Tag>
              ),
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
              render: (value: string) => formatTime(value),
            },
            {
              title: '操作',
              width: 130,
              render: (_value, device) =>
                device.status !== 'blocked' ? (
                  <Popconfirm
                    title={`强制解绑「${device.name}」？`}
                    description="设备会立即失效，需要重新激活。"
                    okText="解绑"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => void unbind(device)}
                  >
                    <Button danger size="small" loading={busy === device.id}>
                      强制解绑
                    </Button>
                  </Popconfirm>
                ) : (
                  '—'
                ),
            },
          ]}
        />
      </Card>
    </Space>
  );
}
