import { useCallback, useEffect, useMemo, useState } from 'react';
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
  fetchContent,
  fetchTenants,
  publishContent,
  type PlatformContent,
  type PlatformTenant,
} from '../api';

const TYPE_LABELS: Record<PlatformContent['type'], string> = {
  template: '模板',
  action_pack: '动作包',
  client: '客户端版本',
  workflow: '工作流',
};

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN');
}

interface PublishFormValues {
  name: string;
  type: PlatformContent['type'];
  version: string;
  tenantId?: string;
  payload: string;
}

export function ContentPage() {
  const { message } = AntdApp.useApp();
  const [content, setContent] = useState<PlatformContent[]>([]);
  const [tenants, setTenants] = useState<PlatformTenant[]>([]);
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [detail, setDetail] = useState<PlatformContent | null>(null);
  const [form] = Form.useForm<PublishFormValues>();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextContent, nextTenants] = await Promise.all([fetchContent(), fetchTenants()]);
      setContent(nextContent);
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

  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return content.filter((item) => {
      if (type && item.type !== type) return false;
      if (!keyword) return true;
      return [item.name, item.version, item.id].join(' ').toLowerCase().includes(keyword);
    });
  }, [content, query, type]);

  async function submit(values: PublishFormValues): Promise<void> {
    let payload: unknown;
    try {
      payload = JSON.parse(values.payload || '{}');
    } catch {
      message.error('payload 不是有效 JSON');
      return;
    }
    setPublishing(true);
    try {
      await publishContent({
        name: values.name.trim(),
        type: values.type,
        version: values.version.trim(),
        tenantId: values.tenantId || null,
        payload,
      });
      setPublishOpen(false);
      form.resetFields();
      await load();
      message.success('内容已发布并完成签名');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPublishing(false);
    }
  }

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Flex align="flex-start" justify="space-between" gap={16} wrap>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            内容运营
          </Typography.Title>
          <Typography.Text type="secondary">
            发布签名内容、模板和工作流，查看官方与租户内容。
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
              form.resetFields();
              form.setFieldsValue({
                type: 'template',
                payload: '{\n  "source": "platform-admin"\n}',
              });
              setPublishOpen(true);
            }}
          >
            发布内容
          </Button>
        </Space>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card>
        <Flex wrap gap={8} style={{ marginBottom: 12 }}>
          <Input.Search
            allowClear
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索名称或版本"
            style={{ width: 260 }}
          />
          <Select
            value={type}
            style={{ width: 160 }}
            onChange={setType}
            options={[
              { value: '', label: '全部类型' },
              ...(Object.entries(TYPE_LABELS) as Array<[string, string]>).map(([value, label]) => ({
                value,
                label,
              })),
            ]}
          />
        </Flex>
        <Table<PlatformContent>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={visible}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          scroll={{ x: 980 }}
          columns={[
            {
              title: '名称',
              dataIndex: 'name',
              width: 220,
              render: (value: string, item) => (
                <Flex vertical gap={2}>
                  <Typography.Text strong>{value}</Typography.Text>
                  <Typography.Text type="secondary">{item.id}</Typography.Text>
                </Flex>
              ),
            },
            {
              title: '类型',
              dataIndex: 'type',
              width: 110,
              render: (value: PlatformContent['type']) => (
                <Tag color="geekblue">{TYPE_LABELS[value] ?? value}</Tag>
              ),
            },
            { title: '版本', dataIndex: 'version', width: 100 },
            {
              title: '范围',
              dataIndex: 'tenantId',
              width: 160,
              render: (value: string | null) =>
                value ? tenantName(value) : <Tag color="green">官方</Tag>,
            },
            {
              title: '签名',
              dataIndex: 'signature',
              width: 160,
              render: (value: string) => (
                <Typography.Text code>{value.slice(0, 16)}…</Typography.Text>
              ),
            },
            {
              title: '发布时间',
              dataIndex: 'publishedAt',
              width: 170,
              render: (value: string) => formatTime(value),
            },
            {
              title: '操作',
              width: 100,
              render: (_value, item) => (
                <Button size="small" onClick={() => setDetail(item)}>
                  详情
                </Button>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={publishOpen}
        title="发布签名内容"
        okText="发布"
        cancelText="取消"
        confirmLoading={publishing}
        onOk={() => form.submit()}
        onCancel={() => setPublishOpen(false)}
        width={680}
        destroyOnHidden
      >
        <Form<PublishFormValues>
          form={form}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void submit(values)}
        >
          <div className="admin-field-grid">
            <Form.Item label="名称" name="name" rules={[{ required: true, message: '请填写名称' }]}>
              <Input />
            </Form.Item>
            <Form.Item label="类型" name="type">
              <Select
                options={(Object.entries(TYPE_LABELS) as Array<[string, string]>).map(
                  ([value, label]) => ({ value, label }),
                )}
              />
            </Form.Item>
            <Form.Item
              label="版本"
              name="version"
              rules={[{ required: true, message: '请填写版本' }]}
            >
              <Input placeholder="例如 3" />
            </Form.Item>
            <Form.Item label="范围" name="tenantId">
              <Select
                allowClear
                placeholder="留空表示官方内容"
                options={tenants.map((tenant) => ({
                  value: tenant.id,
                  label: tenant.name,
                }))}
              />
            </Form.Item>
          </div>
          <Form.Item label="Payload JSON" name="payload">
            <Input.TextArea rows={10} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={detail !== null}
        width={820}
        title={`内容详情 · ${detail?.name ?? ''}`}
        footer={
          <Button type="primary" onClick={() => setDetail(null)}>
            关闭
          </Button>
        }
        onCancel={() => setDetail(null)}
        destroyOnHidden
      >
        {detail ? (
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            <Flex wrap gap={8}>
              <Tag color="geekblue">{TYPE_LABELS[detail.type] ?? detail.type}</Tag>
              <Tag>v{detail.version}</Tag>
              <Tag color={detail.tenantId ? 'blue' : 'green'}>
                {detail.tenantId ? tenantName(detail.tenantId) : '官方'}
              </Tag>
            </Flex>
            <div>
              <Typography.Text strong>Payload</Typography.Text>
              <pre className="admin-json">{JSON.stringify(detail.payload, null, 2)}</pre>
            </div>
            <div>
              <Typography.Text strong>SHA-256</Typography.Text>
              <Typography.Paragraph code copyable={{ text: detail.sha256 }} style={{ margin: 0 }}>
                {detail.sha256}
              </Typography.Paragraph>
            </div>
            <div>
              <Typography.Text strong>签名</Typography.Text>
              <Typography.Paragraph
                code
                copyable={{ text: detail.signature }}
                style={{ margin: 0, wordBreak: 'break-all' }}
              >
                {detail.signature}
              </Typography.Paragraph>
            </div>
          </Space>
        ) : null}
      </Modal>
    </Space>
  );
}
