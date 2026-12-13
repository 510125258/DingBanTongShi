import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Flex,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';

import {
  fetchConnectorListings,
  fetchRevocations,
  fetchTenants,
  publishConnector,
  reviewConnector,
  revokeConnector,
  type ConnectorListing,
  type MarketplaceRevocation,
  type PlatformTenant,
} from '../api';

const STATUS_LABELS: Record<string, string> = {
  pending: '待审核',
  approved: '已通过',
  rejected: '已驳回',
  revoked: '已吊销',
};

function statusTag(value: string) {
  return (
    <Tag
      color={
        value === 'approved'
          ? 'green'
          : value === 'pending'
            ? 'orange'
            : value === 'revoked' || value === 'rejected'
              ? 'red'
              : 'default'
      }
    >
      {STATUS_LABELS[value] ?? value}
    </Tag>
  );
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN');
}

interface PublishValues {
  kind: 'connector' | 'template';
  manifest: string;
  tags?: string;
}

interface ReviewValues {
  decision: 'approve' | 'reject';
  note?: string;
}

interface RevokeValues {
  reason: string;
}

export function ConnectorsPage() {
  const { message } = AntdApp.useApp();
  const [listings, setListings] = useState<ConnectorListing[]>([]);
  const [revocations, setRevocations] = useState<MarketplaceRevocation[]>([]);
  const [tenants, setTenants] = useState<PlatformTenant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [publishOpen, setPublishOpen] = useState(false);
  const [reviewListing, setReviewListing] = useState<ConnectorListing | null>(null);
  const [revokeListing, setRevokeListing] = useState<ConnectorListing | null>(null);
  const [busy, setBusy] = useState('');
  const [publishForm] = Form.useForm<PublishValues>();
  const [reviewForm] = Form.useForm<ReviewValues>();
  const [revokeForm] = Form.useForm<RevokeValues>();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextListings, nextRevocations, nextTenants] = await Promise.all([
        fetchConnectorListings(),
        fetchRevocations(),
        fetchTenants(),
      ]);
      setListings(nextListings);
      setRevocations(nextRevocations.filter((item) => item.kind === 'connector'));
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

  const tenantName = (tenantId: string | null) =>
    tenantId ? (tenants.find((tenant) => tenant.id === tenantId)?.name ?? tenantId) : '官方';

  async function submitPublish(values: PublishValues): Promise<void> {
    let manifest: Record<string, unknown>;
    try {
      manifest = JSON.parse(values.manifest) as Record<string, unknown>;
    } catch {
      message.error('manifest 不是有效 JSON');
      return;
    }
    setBusy('publish');
    try {
      await publishConnector({
        kind: values.kind,
        manifest,
        tags: (values.tags ?? '')
          .split(/[,，]/)
          .map((tag) => tag.trim())
          .filter(Boolean),
      });
      setPublishOpen(false);
      publishForm.resetFields();
      await load();
      message.success('连接器已发布登记');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  }

  async function submitReview(values: ReviewValues): Promise<void> {
    if (!reviewListing) {
      return;
    }
    setBusy(reviewListing.id);
    try {
      await reviewConnector(reviewListing.id, values.decision, values.note?.trim() ?? '');
      setReviewListing(null);
      await load();
      message.success(values.decision === 'approve' ? '连接器已通过' : '连接器已驳回');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  }

  async function submitRevoke(values: RevokeValues): Promise<void> {
    if (!revokeListing) {
      return;
    }
    setBusy(revokeListing.id);
    try {
      await revokeConnector(revokeListing.id, values.reason.trim());
      setRevokeListing(null);
      await load();
      message.success('连接器已吊销');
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
            连接器注册表
          </Typography.Title>
          <Typography.Text type="secondary">
            审核连接器与模板、发布官方登记并维护吊销记录。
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
              publishForm.resetFields();
              publishForm.setFieldsValue({ kind: 'connector' });
              setPublishOpen(true);
            }}
          >
            发布连接器
          </Button>
        </Space>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card title="连接器审核">
        <Table<ConnectorListing>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={listings}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          scroll={{ x: 1040 }}
          columns={[
            {
              title: '连接器',
              width: 240,
              render: (_value, item) => (
                <Flex vertical gap={2}>
                  <Typography.Text strong>{item.name}</Typography.Text>
                  <Typography.Text type="secondary">{item.connectorId}</Typography.Text>
                </Flex>
              ),
            },
            {
              title: '类型',
              dataIndex: 'kind',
              width: 100,
              render: (value: string) => (
                <Tag color={value === 'template' ? 'blue' : 'green'}>
                  {value === 'template' ? '模板' : '连接器'}
                </Tag>
              ),
            },
            { title: '版本', dataIndex: 'version', width: 100 },
            {
              title: '来源',
              width: 150,
              render: (_value, item) => tenantName(item.tenantId),
            },
            {
              title: '标签',
              dataIndex: 'tags',
              render: (value: string[]) => value.join(' · ') || '—',
            },
            {
              title: '状态',
              dataIndex: 'status',
              width: 110,
              render: (value: string) => statusTag(value),
            },
            {
              title: '提交时间',
              dataIndex: 'submittedAt',
              width: 170,
              render: (value: string) => formatTime(value),
            },
            {
              title: '操作',
              width: 200,
              render: (_value, item) => (
                <Space size={6}>
                  {item.status === 'pending' ? (
                    <Button
                      type="primary"
                      size="small"
                      loading={busy === item.id}
                      onClick={() => {
                        setReviewListing(item);
                        reviewForm.setFieldsValue({ decision: 'approve', note: '' });
                      }}
                    >
                      审核
                    </Button>
                  ) : null}
                  {item.status === 'approved' ? (
                    <Button
                      danger
                      size="small"
                      loading={busy === item.id}
                      onClick={() => {
                        revokeForm.setFieldsValue({ reason: '' });
                        setRevokeListing(item);
                      }}
                    >
                      吊销
                    </Button>
                  ) : null}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Card title="吊销记录">
        <Table<MarketplaceRevocation>
          size="small"
          rowKey="id"
          pagination={false}
          dataSource={revocations}
          locale={{ emptyText: '还没有吊销记录。' }}
          columns={[
            {
              title: '时间',
              dataIndex: 'revokedAt',
              width: 170,
              render: (value: string) => formatTime(value),
            },
            { title: '目标', dataIndex: 'targetId', width: 220 },
            {
              title: '版本',
              dataIndex: 'version',
              width: 100,
              render: (value: string | null) => value || '全部版本',
            },
            { title: '原因', dataIndex: 'reason' },
            { title: '操作者', dataIndex: 'revokedBy', width: 200 },
          ]}
        />
      </Card>

      <Modal
        open={publishOpen}
        title="发布官方连接器 / 模板"
        okText="发布登记"
        cancelText="取消"
        confirmLoading={busy === 'publish'}
        onOk={() => publishForm.submit()}
        onCancel={() => setPublishOpen(false)}
        width={760}
        destroyOnHidden
      >
        <Form<PublishValues>
          form={publishForm}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void submitPublish(values)}
        >
          <Form.Item label="类型" name="kind">
            <Select
              options={[
                { value: 'connector', label: '连接器' },
                { value: 'template', label: '模板' },
              ]}
            />
          </Form.Item>
          <Form.Item
            label="manifest JSON"
            name="manifest"
            rules={[{ required: true, message: '请填写 manifest' }]}
          >
            <Input.TextArea rows={10} />
          </Form.Item>
          <Form.Item label="标签（逗号分隔）" name="tags">
            <Input />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={reviewListing !== null}
        title={`审核连接器 · ${reviewListing?.name ?? ''}`}
        okText="提交"
        cancelText="取消"
        confirmLoading={busy === reviewListing?.id}
        onOk={() => reviewForm.submit()}
        onCancel={() => setReviewListing(null)}
        destroyOnHidden
      >
        <Form<ReviewValues>
          form={reviewForm}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void submitReview(values)}
        >
          <Form.Item label="审核结果" name="decision">
            <Select
              options={[
                { value: 'approve', label: '通过' },
                { value: 'reject', label: '驳回' },
              ]}
            />
          </Form.Item>
          <Form.Item label="审核备注" name="note">
            <Input.TextArea rows={4} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={revokeListing !== null}
        title={`吊销连接器 · ${revokeListing?.name ?? ''}`}
        okText="吊销"
        cancelText="取消"
        okButtonProps={{ danger: true }}
        confirmLoading={busy === revokeListing?.id}
        onOk={() => revokeForm.submit()}
        onCancel={() => setRevokeListing(null)}
        destroyOnHidden
      >
        <Form<RevokeValues>
          form={revokeForm}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void submitRevoke(values)}
        >
          <Form.Item
            label="吊销原因"
            name="reason"
            rules={[{ required: true, message: '请填写吊销原因' }]}
          >
            <Input.TextArea rows={4} />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
