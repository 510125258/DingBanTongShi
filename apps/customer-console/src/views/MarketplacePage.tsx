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
  fetchMarketplaceConnectors,
  fetchMarketplacePlugins,
  submitMarketplaceConnector,
  submitMarketplacePlugin,
  type MarketplaceConnector,
  type MarketplacePlugin,
} from '../api';

interface PluginFormValues {
  manifest: string;
  files: string;
  signature: string;
  downloadUrl: string;
  sha256: string;
}

interface ConnectorFormValues {
  kind: 'connector' | 'template';
  manifest: string;
  publisher: string;
  tags?: string;
}

function statusTag(value: string | undefined) {
  if (value === 'approved') return <Tag color="green">已通过</Tag>;
  if (value === 'pending') return <Tag color="orange">待审核</Tag>;
  if (value === 'rejected') return <Tag color="red">已驳回</Tag>;
  if (value === 'revoked') return <Tag color="magenta">已吊销</Tag>;
  return <Tag>{value ?? '—'}</Tag>;
}

export function MarketplacePage() {
  const { message } = AntdApp.useApp();
  const [plugins, setPlugins] = useState<MarketplacePlugin[]>([]);
  const [connectors, setConnectors] = useState<MarketplaceConnector[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pluginOpen, setPluginOpen] = useState(false);
  const [connectorOpen, setConnectorOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [pluginForm] = Form.useForm<PluginFormValues>();
  const [connectorForm] = Form.useForm<ConnectorFormValues>();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextPlugins, nextConnectors] = await Promise.all([
        fetchMarketplacePlugins(),
        fetchMarketplaceConnectors(),
      ]);
      setPlugins(nextPlugins);
      setConnectors(nextConnectors);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitPlugin(values: PluginFormValues): Promise<void> {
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
    setSubmitting(true);
    try {
      await submitMarketplacePlugin({
        manifest,
        files,
        package: {
          downloadUrl: values.downloadUrl.trim(),
          sha256: values.sha256.trim(),
          signature,
        },
      });
      setPluginOpen(false);
      pluginForm.resetFields();
      await load();
      message.success('插件已提交审核');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSubmitting(false);
    }
  }

  async function submitConnector(values: ConnectorFormValues): Promise<void> {
    let manifest: Record<string, unknown>;
    let publisher: Record<string, unknown>;
    try {
      manifest = JSON.parse(values.manifest) as Record<string, unknown>;
      publisher = JSON.parse(values.publisher) as Record<string, unknown>;
    } catch {
      message.error('manifest 或 publisher 不是有效 JSON');
      return;
    }
    setSubmitting(true);
    try {
      await submitMarketplaceConnector({
        kind: values.kind,
        manifest,
        publisher,
        tags: (values.tags ?? '')
          .split(/[,，]/)
          .map((tag) => tag.trim())
          .filter(Boolean),
      });
      setConnectorOpen(false);
      connectorForm.resetFields();
      await load();
      message.success('连接器已提交审核');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Flex align="flex-start" justify="space-between" gap={16} wrap>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            插件与连接器
          </Typography.Title>
          <Typography.Text type="secondary">
            查看企业已提交和公开市场上的插件、连接器与模板。
          </Typography.Text>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
          <Button
            icon={<PlusOutlined />}
            onClick={() => {
              pluginForm.resetFields();
              setPluginOpen(true);
            }}
          >
            提交插件
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              connectorForm.resetFields();
              connectorForm.setFieldsValue({ kind: 'connector' });
              setConnectorOpen(true);
            }}
          >
            提交连接器
          </Button>
        </Space>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card title="插件">
        <Table<MarketplacePlugin>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={plugins}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          columns={[
            { title: '名称', dataIndex: 'name' },
            { title: '版本', dataIndex: 'version', width: 100 },
            { title: '发布者', dataIndex: 'publisher', width: 180 },
            {
              title: '权限',
              render: (_value, item) => (item.manifest?.permissions ?? []).join(', ') || '—',
            },
            {
              title: '状态',
              dataIndex: 'status',
              width: 110,
              render: (value: string | undefined) => statusTag(value),
            },
          ]}
        />
      </Card>

      <Card title="连接器与模板">
        <Table<MarketplaceConnector>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={connectors}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          columns={[
            { title: '名称', dataIndex: 'name' },
            {
              title: '类型',
              dataIndex: 'kind',
              width: 100,
              render: (value: string) =>
                value === 'template' ? (
                  <Tag color="blue">模板</Tag>
                ) : (
                  <Tag color="green">连接器</Tag>
                ),
            },
            { title: '版本', dataIndex: 'version', width: 100 },
            {
              title: '标签',
              dataIndex: 'tags',
              render: (value: string[]) => value.join(' · ') || '—',
            },
            { title: '发布者', dataIndex: 'publisher', width: 180 },
            {
              title: '状态',
              dataIndex: 'status',
              width: 110,
              render: (value: string | undefined) => statusTag(value),
            },
          ]}
        />
      </Card>

      <Modal
        open={pluginOpen}
        title="提交插件审核"
        okText="提交"
        cancelText="取消"
        confirmLoading={submitting}
        onOk={() => pluginForm.submit()}
        onCancel={() => setPluginOpen(false)}
        width={760}
        destroyOnHidden
      >
        <Form<PluginFormValues>
          form={pluginForm}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void submitPlugin(values)}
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
            <Input.TextArea rows={3} />
          </Form.Item>
          <Form.Item
            label="package.signature JSON"
            name="signature"
            rules={[{ required: true, message: '请填写签名' }]}
          >
            <Input.TextArea rows={3} />
          </Form.Item>
          <div className="console-field-grid">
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

      <Modal
        open={connectorOpen}
        title="提交连接器 / 模板审核"
        okText="提交"
        cancelText="取消"
        confirmLoading={submitting}
        onOk={() => connectorForm.submit()}
        onCancel={() => setConnectorOpen(false)}
        width={760}
        destroyOnHidden
      >
        <Form<ConnectorFormValues>
          form={connectorForm}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void submitConnector(values)}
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
            <Input.TextArea rows={8} />
          </Form.Item>
          <Form.Item
            label="publisher 签名 JSON"
            name="publisher"
            rules={[{ required: true, message: '请填写 publisher 签名' }]}
          >
            <Input.TextArea rows={5} />
          </Form.Item>
          <Form.Item label="标签（逗号分隔）" name="tags">
            <Input />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
