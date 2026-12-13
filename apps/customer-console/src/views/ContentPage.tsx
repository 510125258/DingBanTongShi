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

import { fetchContent, publishContent, type OrgContent } from '../api';

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN');
}

interface PublishValues {
  name: string;
  type: string;
  version: string;
  payload: string;
}

export function ContentPage() {
  const { message } = AntdApp.useApp();
  const [content, setContent] = useState<OrgContent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [detail, setDetail] = useState<OrgContent | null>(null);
  const [form] = Form.useForm<PublishValues>();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setContent(await fetchContent());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const official = useMemo(() => content.filter((item) => !item.tenantId), [content]);
  const own = useMemo(() => content.filter((item) => item.tenantId), [content]);

  async function submit(values: PublishValues): Promise<void> {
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
        payload,
      });
      setPublishOpen(false);
      form.resetFields();
      await load();
      message.success('内容已发布');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPublishing(false);
    }
  }

  const columns = [
    {
      title: '名称',
      dataIndex: 'name',
      width: 220,
      render: (value: string, item: OrgContent) => (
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
      render: (value: string) => <Tag color="geekblue">{value}</Tag>,
    },
    { title: '版本', dataIndex: 'version', width: 100 },
    {
      title: '范围',
      dataIndex: 'tenantId',
      width: 120,
      render: (value: string | null | undefined) =>
        value ? <Tag color="blue">企业</Tag> : <Tag color="green">官方</Tag>,
    },
    {
      title: '发布时间',
      dataIndex: 'publishedAt',
      width: 170,
      render: (value: string) => formatTime(value),
    },
    {
      title: '操作',
      width: 90,
      render: (_value: unknown, item: OrgContent) => (
        <Button size="small" onClick={() => setDetail(item)}>
          详情
        </Button>
      ),
    },
  ];

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Flex align="flex-start" justify="space-between" gap={16} wrap>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            内容管理
          </Typography.Title>
          <Typography.Text type="secondary">
            查看官方内容，并发布企业自己的模板和工作流。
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
              form.setFieldsValue({ type: 'template', payload: '{}' });
              setPublishOpen(true);
            }}
          >
            发布内容
          </Button>
        </Space>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card title="官方内容">
        <Table<OrgContent>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={official}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          columns={columns}
        />
      </Card>

      <Card title="企业内容">
        <Table<OrgContent>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={own}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          columns={columns}
        />
      </Card>

      <Modal
        open={publishOpen}
        title="发布内容"
        okText="发布"
        cancelText="取消"
        confirmLoading={publishing}
        onOk={() => form.submit()}
        onCancel={() => setPublishOpen(false)}
        width={680}
        destroyOnHidden
      >
        <Form<PublishValues>
          form={form}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void submit(values)}
        >
          <div className="console-field-grid">
            <Form.Item label="名称" name="name" rules={[{ required: true, message: '请填写名称' }]}>
              <Input />
            </Form.Item>
            <Form.Item label="类型" name="type">
              <Select
                options={[
                  { value: 'template', label: '模板' },
                  { value: 'workflow', label: '工作流' },
                  { value: 'action_pack', label: '动作包' },
                ]}
              />
            </Form.Item>
            <Form.Item
              label="版本"
              name="version"
              rules={[{ required: true, message: '请填写版本' }]}
            >
              <Input placeholder="例如 1" />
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
            <Flex gap={8} wrap>
              <Tag color="geekblue">{detail.type}</Tag>
              <Tag>v{detail.version}</Tag>
              <Tag color={detail.tenantId ? 'blue' : 'green'}>
                {detail.tenantId ? '企业' : '官方'}
              </Tag>
            </Flex>
            <pre className="console-json">{JSON.stringify(detail.payload ?? {}, null, 2)}</pre>
          </Space>
        ) : null}
      </Modal>
    </Space>
  );
}
