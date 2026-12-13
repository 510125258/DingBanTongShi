import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';

import {
  changeTenantStatus,
  createTenant,
  fetchTenants,
  updateTenantQuotas,
  type PlatformTenant,
} from '../api';

interface TenantFormValues {
  name: string;
  ownerName: string;
  ownerEmail: string;
  plan: string;
  seats: number;
  monthlyRunQuota: number;
  apiRateLimitPerMinute: number;
  storageQuotaMb: number;
}

interface QuotaFormValues {
  monthlyRunQuota: number;
  apiRateLimitPerMinute: number;
  storageQuotaMb: number;
}

export function TenantsPage() {
  const { message } = AntdApp.useApp();
  const [tenants, setTenants] = useState<PlatformTenant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [quotaTenant, setQuotaTenant] = useState<PlatformTenant | null>(null);
  const [quotaBusy, setQuotaBusy] = useState(false);
  const [setupToken, setSetupToken] = useState<{ email: string; token: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [createForm] = Form.useForm<TenantFormValues>();
  const [quotaForm] = Form.useForm<QuotaFormValues>();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setTenants(await fetchTenants());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitCreate(values: TenantFormValues): Promise<void> {
    setCreateBusy(true);
    try {
      const result = await createTenant({
        name: values.name.trim(),
        ownerName: values.ownerName.trim(),
        ownerEmail: values.ownerEmail.trim(),
        plan: values.plan.trim() || 'professional',
        seats: values.seats,
        monthlyRunQuota: values.monthlyRunQuota,
        apiRateLimitPerMinute: values.apiRateLimitPerMinute,
        storageQuotaMb: values.storageQuotaMb,
      });
      setCreateOpen(false);
      createForm.resetFields();
      setSetupToken({
        email: result.owner.email,
        token: result.passwordSetupToken,
      });
      await load();
      message.success('企业已创建并签发许可证');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setCreateBusy(false);
    }
  }

  function openQuotas(tenant: PlatformTenant): void {
    setQuotaTenant(tenant);
    quotaForm.setFieldsValue({
      monthlyRunQuota: tenant.monthlyRunQuota ?? 0,
      apiRateLimitPerMinute: tenant.apiRateLimitPerMinute ?? 600,
      storageQuotaMb: tenant.storageQuotaMb ?? 0,
    });
  }

  async function submitQuotas(values: QuotaFormValues): Promise<void> {
    if (!quotaTenant) {
      return;
    }
    setQuotaBusy(true);
    try {
      await updateTenantQuotas(quotaTenant.id, values);
      setQuotaTenant(null);
      await load();
      message.success('配额已更新');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setQuotaBusy(false);
    }
  }

  async function toggleStatus(tenant: PlatformTenant): Promise<void> {
    setBusy(tenant.id);
    try {
      await changeTenantStatus(tenant.id, tenant.status === 'active' ? 'suspend' : 'resume');
      await load();
      message.success(tenant.status === 'active' ? '企业已暂停' : '企业已恢复');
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
            企业租户
          </Typography.Title>
          <Typography.Text type="secondary">
            创建企业、签发许可证、调整配额和暂停企业。
          </Typography.Text>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              createForm.resetFields();
              createForm.setFieldsValue({
                plan: 'professional',
                seats: 5,
                monthlyRunQuota: 0,
                apiRateLimitPerMinute: 600,
                storageQuotaMb: 0,
              });
              setCreateOpen(true);
            }}
          >
            创建企业
          </Button>
        </Space>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card>
        <Table<PlatformTenant>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={tenants}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          scroll={{ x: 1180 }}
          columns={[
            {
              title: '企业',
              dataIndex: 'name',
              width: 220,
              render: (value: string, tenant) => (
                <Flex vertical gap={2}>
                  <Typography.Text strong>{value}</Typography.Text>
                  <Typography.Text type="secondary">{tenant.id}</Typography.Text>
                </Flex>
              ),
            },
            {
              title: '状态',
              dataIndex: 'status',
              width: 100,
              render: (value: string) => (
                <Tag color={value === 'active' ? 'green' : 'orange'}>
                  {value === 'active' ? '正常' : '已暂停'}
                </Tag>
              ),
            },
            {
              title: '套餐 / 席位',
              width: 150,
              render: (_value, tenant) => `${tenant.plan} · ${tenant.seats} 席位`,
            },
            { title: '成员', dataIndex: 'members', width: 80 },
            { title: '设备', dataIndex: 'devices', width: 80 },
            {
              title: '许可证',
              width: 180,
              render: (_value, tenant) =>
                tenant.license ? (
                  <Flex vertical gap={2}>
                    <Tag color={tenant.license.state === 'active' ? 'green' : 'orange'}>
                      {tenant.license.state === 'active' ? '正常' : tenant.license.state}
                    </Tag>
                    <Typography.Text code>{tenant.license.activationCode}</Typography.Text>
                  </Flex>
                ) : (
                  '—'
                ),
            },
            {
              title: '配额',
              width: 200,
              render: (_value, tenant) => (
                <Flex vertical gap={2}>
                  <span>
                    {tenant.monthlyRunQuota ? `${tenant.monthlyRunQuota} 次/月` : '运行不限'}
                  </span>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {tenant.apiRateLimitPerMinute || 600}/min ·{' '}
                    {tenant.storageQuotaMb ? `${tenant.storageQuotaMb} MB` : '存储不限'}
                  </Typography.Text>
                </Flex>
              ),
            },
            {
              title: '操作',
              width: 180,
              render: (_value, tenant) => (
                <Space size={6}>
                  <Button size="small" onClick={() => openQuotas(tenant)}>
                    配额
                  </Button>
                  <Popconfirm
                    title={tenant.status === 'active' ? '暂停该企业？' : '恢复该企业？'}
                    okText={tenant.status === 'active' ? '暂停' : '恢复'}
                    cancelText="取消"
                    okButtonProps={{ danger: tenant.status === 'active' }}
                    onConfirm={() => void toggleStatus(tenant)}
                  >
                    <Button
                      danger={tenant.status === 'active'}
                      size="small"
                      loading={busy === tenant.id}
                    >
                      {tenant.status === 'active' ? '暂停' : '恢复'}
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={createOpen}
        title="创建企业"
        okText="创建并签发许可证"
        cancelText="取消"
        confirmLoading={createBusy}
        onOk={() => createForm.submit()}
        onCancel={() => setCreateOpen(false)}
        width={620}
        destroyOnHidden
      >
        <Form<TenantFormValues>
          form={createForm}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void submitCreate(values)}
        >
          <div className="admin-field-grid">
            <Form.Item
              label="企业名称"
              name="name"
              rules={[{ required: true, message: '请填写企业名称' }]}
            >
              <Input />
            </Form.Item>
            <Form.Item
              label="负责人姓名"
              name="ownerName"
              rules={[{ required: true, message: '请填写负责人姓名' }]}
            >
              <Input />
            </Form.Item>
            <Form.Item
              label="负责人邮箱"
              name="ownerEmail"
              rules={[{ required: true, type: 'email', message: '请填写负责人邮箱' }]}
            >
              <Input />
            </Form.Item>
            <Form.Item label="套餐" name="plan">
              <Input />
            </Form.Item>
            <Form.Item label="席位" name="seats">
              <InputNumber min={1} max={1000} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="月运行配额（0 不限）" name="monthlyRunQuota">
              <InputNumber min={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="每分钟 API 限额" name="apiRateLimitPerMinute">
              <InputNumber min={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="存储配额 MB（0 不限）" name="storageQuotaMb">
              <InputNumber min={0} style={{ width: '100%' }} />
            </Form.Item>
          </div>
        </Form>
      </Modal>

      <Modal
        open={quotaTenant !== null}
        title={`调整配额 · ${quotaTenant?.name ?? ''}`}
        okText="保存"
        cancelText="取消"
        confirmLoading={quotaBusy}
        onOk={() => quotaForm.submit()}
        onCancel={() => setQuotaTenant(null)}
        destroyOnHidden
      >
        <Form<QuotaFormValues>
          form={quotaForm}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void submitQuotas(values)}
        >
          <Form.Item label="月运行配额（0 不限）" name="monthlyRunQuota">
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item label="每分钟 API 限额" name="apiRateLimitPerMinute">
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item label="存储配额 MB（0 不限）" name="storageQuotaMb">
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={setupToken !== null}
        title="负责人密码设置 token"
        okText="我已保存"
        onOk={() => setSetupToken(null)}
        onCancel={() => setSetupToken(null)}
      >
        <Alert
          type="warning"
          showIcon
          title="请把 token 单独发送给企业负责人，设置密码前无法登录。"
          description={
            setupToken ? (
              <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                <Typography.Text strong>{setupToken.email}</Typography.Text>
                <Typography.Paragraph
                  copyable={{ text: setupToken.token }}
                  code
                  style={{ margin: 0 }}
                >
                  {setupToken.token}
                </Typography.Paragraph>
              </Space>
            ) : null
          }
        />
      </Modal>
    </Space>
  );
}
