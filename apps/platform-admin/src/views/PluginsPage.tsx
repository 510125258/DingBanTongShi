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
  fetchPluginListings,
  fetchRevocations,
  fetchTenants,
  importPlugin,
  reviewPlugin,
  revokePlugin,
  type MarketplaceRevocation,
  type PlatformTenant,
  type PluginListing,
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

interface ReviewValues {
  decision: 'approve' | 'reject';
  note?: string;
}

interface RevokeValues {
  reason: string;
}

interface ImportValues {
  manifest: string;
  files: string;
  signature: string;
  downloadUrl: string;
  sha256: string;
}

export function PluginsPage() {
  const { message } = AntdApp.useApp();
  const [listings, setListings] = useState<PluginListing[]>([]);
  const [revocations, setRevocations] = useState<MarketplaceRevocation[]>([]);
  const [tenants, setTenants] = useState<PlatformTenant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reviewListing, setReviewListing] = useState<PluginListing | null>(null);
  const [revokeListing, setRevokeListing] = useState<PluginListing | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [reviewForm] = Form.useForm<ReviewValues>();
  const [revokeForm] = Form.useForm<RevokeValues>();
  const [importForm] = Form.useForm<ImportValues>();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextListings, nextRevocations, nextTenants] = await Promise.all([
        fetchPluginListings(),
        fetchRevocations(),
        fetchTenants(),
      ]);
      setListings(nextListings);
      setRevocations(nextRevocations.filter((item) => item.kind === 'plugin'));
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

  function openReview(listing: PluginListing): void {
    setReviewListing(listing);
    reviewForm.setFieldsValue({ decision: 'approve', note: '' });
  }

  async function submitReview(values: ReviewValues): Promise<void> {
    if (!reviewListing) {
      return;
    }
    setBusy(reviewListing.id);
    try {
      await reviewPlugin(reviewListing.id, values.decision, values.note?.trim() ?? '');
      setReviewListing(null);
      await load();
      message.success(values.decision === 'approve' ? '插件已通过' : '插件已驳回');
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
      await revokePlugin(revokeListing.id, values.reason.trim());
      setRevokeListing(null);
      await load();
      message.success('插件已吊销并写入吊销列表');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  }

  async function submitImport(values: ImportValues): Promise<void> {
    let manifest: Record<string, unknown>;
    let files: Record<string, string>;
    let signature: Record<string, unknown>;
    try {
      manifest = JSON.parse(values.manifest) as Record<string, unknown>;
      files = JSON.parse(values.files) as Record<string, string>;
      signature = JSON.parse(values.signature) as Record<string, unknown>;
    } catch {
      message.error('manifest、files 或 signature 不是有效 JSON');
      return;
    }
    setBusy('import');
    try {
      await importPlugin({
        manifest,
        files,
        package: {
          downloadUrl: values.downloadUrl.trim(),
          sha256: values.sha256.trim(),
          signature,
        },
      });
      setImportOpen(false);
      importForm.resetFields();
      await load();
      message.success('插件已导入并进入审核');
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
            插件市场
          </Typography.Title>
          <Typography.Text type="secondary">
            审核插件版本、导入插件提交并维护吊销记录。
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
              importForm.resetFields();
              setImportOpen(true);
            }}
          >
            导入插件提交
          </Button>
        </Space>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card title="插件审核">
        <Table<PluginListing>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={listings}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          scroll={{ x: 1100 }}
          columns={[
            {
              title: '插件',
              width: 240,
              render: (_value, item) => (
                <Flex vertical gap={2}>
                  <Typography.Text strong>{item.name}</Typography.Text>
                  <Typography.Text type="secondary">{item.pluginId}</Typography.Text>
                </Flex>
              ),
            },
            { title: '版本', dataIndex: 'version', width: 100 },
            {
              title: '来源',
              width: 150,
              render: (_value, item) => tenantName(item.tenantId),
            },
            {
              title: '权限',
              render: (_value, item) => (item.manifest?.permissions ?? []).join(', ') || '—',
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
                      onClick={() => openReview(item)}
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
        open={reviewListing !== null}
        title={`审核插件 · ${reviewListing?.name ?? ''}`}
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
        title={`吊销插件 · ${revokeListing?.name ?? ''}`}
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
            <Input.TextArea rows={4} placeholder="客户端同步后立即停用该版本" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={importOpen}
        title="导入插件提交"
        okText="提交审核"
        cancelText="取消"
        confirmLoading={busy === 'import'}
        onOk={() => importForm.submit()}
        onCancel={() => setImportOpen(false)}
        width={760}
        destroyOnHidden
      >
        <Form<ImportValues>
          form={importForm}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void submitImport(values)}
        >
          <Form.Item
            label="插件 manifest JSON"
            name="manifest"
            rules={[{ required: true, message: '请填写 manifest' }]}
          >
            <Input.TextArea rows={4} />
          </Form.Item>
          <Form.Item
            label="文件哈希 JSON"
            name="files"
            rules={[{ required: true, message: '请填写文件哈希' }]}
          >
            <Input.TextArea rows={3} placeholder='{"index.mjs":"<sha256>"}' />
          </Form.Item>
          <Form.Item
            label="package.signature JSON"
            name="signature"
            rules={[{ required: true, message: '请填写签名' }]}
          >
            <Input.TextArea rows={3} />
          </Form.Item>
          <div className="admin-field-grid">
            <Form.Item
              label="包下载地址"
              name="downloadUrl"
              rules={[{ required: true, message: '请填写下载地址' }]}
            >
              <Input placeholder="https://…" />
            </Form.Item>
            <Form.Item
              label="包 SHA-256"
              name="sha256"
              rules={[{ required: true, message: '请填写 SHA-256' }]}
            >
              <Input />
            </Form.Item>
          </div>
        </Form>
      </Modal>
    </Space>
  );
}
