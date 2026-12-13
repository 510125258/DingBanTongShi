import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Flex,
  Form,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { ReloadOutlined } from '@ant-design/icons';

import {
  fetchLicenses,
  fetchTenants,
  renewLicense,
  revokeLicense,
  updateLicenseFeatures,
  type PlatformLicense,
  type PlatformTenant,
} from '../api';

const FEATURES = [
  'cloud.queue',
  'cloud.robots',
  'sso',
  'scim',
  'slo',
  'audit.export',
  'remoteOps',
  'marketplace.publish',
  'connectors.registry',
  'evidence.extended',
];

function formatTime(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN');
}

interface FeatureFormValues {
  features: string[];
}

export function LicensesPage() {
  const { message } = AntdApp.useApp();
  const [licenses, setLicenses] = useState<PlatformLicense[]>([]);
  const [tenants, setTenants] = useState<PlatformTenant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [featureLicense, setFeatureLicense] = useState<PlatformLicense | null>(null);
  const [featureBusy, setFeatureBusy] = useState(false);
  const [featureForm] = Form.useForm<FeatureFormValues>();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextLicenses, nextTenants] = await Promise.all([fetchLicenses(), fetchTenants()]);
      setLicenses(nextLicenses);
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

  function openFeatures(license: PlatformLicense): void {
    setFeatureLicense(license);
    featureForm.setFieldsValue({ features: license.features ?? [] });
  }

  async function submitFeatures(values: FeatureFormValues): Promise<void> {
    if (!featureLicense) {
      return;
    }
    setFeatureBusy(true);
    try {
      await updateLicenseFeatures(featureLicense.id, values.features);
      setFeatureLicense(null);
      await load();
      message.success('许可证功能已更新');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setFeatureBusy(false);
    }
  }

  async function revoke(license: PlatformLicense): Promise<void> {
    setBusy(license.id);
    try {
      await revokeLicense(license.id);
      await load();
      message.success('许可证已撤销');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  }

  async function renew(license: PlatformLicense): Promise<void> {
    setBusy(license.id);
    try {
      const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
      await renewLicense(license.id, expiresAt);
      await load();
      message.success('许可证已恢复一年');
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
            许可证
          </Typography.Title>
          <Typography.Text type="secondary">
            管理全平台许可证、功能开关、撤销和续期。
          </Typography.Text>
        </div>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
          刷新
        </Button>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card>
        <Table<PlatformLicense>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={licenses}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          scroll={{ x: 1180 }}
          columns={[
            {
              title: '企业',
              dataIndex: 'tenantId',
              width: 180,
              render: (value: string) => tenantName(value),
            },
            { title: '套餐', dataIndex: 'plan', width: 130 },
            { title: '席位', dataIndex: 'seats', width: 80 },
            {
              title: '功能',
              dataIndex: 'features',
              render: (value: string[]) => (
                <Flex vertical gap={2}>
                  <span>{value.length} 项</span>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {value.slice(0, 2).join(' · ') || '无'}
                  </Typography.Text>
                </Flex>
              ),
            },
            {
              title: '激活码',
              dataIndex: 'activationCode',
              width: 150,
              render: (value: string) => <Typography.Text code>{value}</Typography.Text>,
            },
            {
              title: '到期时间',
              dataIndex: 'expiresAt',
              width: 170,
              render: (value: string) => formatTime(value),
            },
            {
              title: '状态',
              dataIndex: 'state',
              width: 110,
              render: (_value, license) => (
                <Tag
                  color={
                    license.status === 'revoked'
                      ? 'red'
                      : license.state === 'active'
                        ? 'green'
                        : 'orange'
                  }
                >
                  {license.status === 'revoked'
                    ? '已撤销'
                    : license.state === 'active'
                      ? '正常'
                      : license.state}
                </Tag>
              ),
            },
            {
              title: '操作',
              width: 220,
              render: (_value, license) => (
                <Space size={6}>
                  <Button size="small" onClick={() => openFeatures(license)}>
                    功能
                  </Button>
                  {license.status === 'active' ? (
                    <Popconfirm
                      title="撤销该许可证？"
                      description="客户端将停止云端执行。"
                      okText="撤销"
                      cancelText="取消"
                      okButtonProps={{ danger: true }}
                      onConfirm={() => void revoke(license)}
                    >
                      <Button danger size="small" loading={busy === license.id}>
                        撤销
                      </Button>
                    </Popconfirm>
                  ) : (
                    <Button
                      size="small"
                      loading={busy === license.id}
                      onClick={() => void renew(license)}
                    >
                      续期一年
                    </Button>
                  )}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={featureLicense !== null}
        title={`许可证功能 · ${featureLicense ? tenantName(featureLicense.tenantId) : ''}`}
        okText="保存"
        cancelText="取消"
        confirmLoading={featureBusy}
        onOk={() => featureForm.submit()}
        onCancel={() => setFeatureLicense(null)}
        destroyOnHidden
      >
        <Form<FeatureFormValues>
          form={featureForm}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void submitFeatures(values)}
        >
          <Form.Item label="功能" name="features">
            <Select
              mode="multiple"
              options={FEATURES.map((feature) => ({ value: feature, label: feature }))}
            />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
