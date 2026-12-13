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
  createPublisher,
  fetchPublishers,
  setPublisherStatus,
  settlePublisher,
  type PlatformPublisher,
} from '../api';

interface PublisherFormValues {
  name: string;
  email: string;
  revenueSharePercent: number;
  payoutNote?: string;
}

function money(cents: number): string {
  return `¥${(cents / 100).toFixed(2)}`;
}

export function PublishersPage() {
  const { message } = AntdApp.useApp();
  const [publishers, setPublishers] = useState<PlatformPublisher[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState('');
  const [form] = Form.useForm<PublisherFormValues>();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setPublishers(await fetchPublishers());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(values: PublisherFormValues): Promise<void> {
    setCreating(true);
    try {
      await createPublisher({
        name: values.name.trim(),
        email: values.email.trim(),
        revenueSharePercent: values.revenueSharePercent,
        ...(values.payoutNote?.trim() ? { payoutNote: values.payoutNote.trim() } : {}),
      });
      setCreateOpen(false);
      form.resetFields();
      await load();
      message.success('发布者已创建');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setCreating(false);
    }
  }

  async function settle(publisher: PlatformPublisher): Promise<void> {
    setBusy(publisher.id);
    try {
      await settlePublisher(publisher.id);
      await load();
      message.success('已标记该发布者的未结算分成');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  }

  async function toggle(publisher: PlatformPublisher): Promise<void> {
    setBusy(publisher.id);
    try {
      await setPublisherStatus(
        publisher.id,
        publisher.status === 'active' ? 'suspended' : 'active',
      );
      await load();
      message.success(publisher.status === 'active' ? '发布者已暂停' : '发布者已启用');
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
            发布者
          </Typography.Title>
          <Typography.Text type="secondary">
            管理发布者账号、分成比例、下载账本和结算标记。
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
              form.setFieldsValue({ revenueSharePercent: 70 });
              setCreateOpen(true);
            }}
          >
            创建发布者
          </Button>
        </Space>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card>
        <Table<PlatformPublisher>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={publishers}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          scroll={{ x: 1080 }}
          columns={[
            {
              title: '发布者',
              width: 240,
              render: (_value, publisher) => (
                <Flex vertical gap={2}>
                  <Typography.Text strong>{publisher.name}</Typography.Text>
                  <Typography.Text type="secondary">{publisher.email}</Typography.Text>
                </Flex>
              ),
            },
            {
              title: '分成比例',
              dataIndex: 'revenueSharePercent',
              width: 110,
              render: (value: number) => `${value}%`,
            },
            { title: '下载', dataIndex: 'downloads', width: 90 },
            {
              title: '累计分成',
              dataIndex: 'publisherRevenueCents',
              width: 130,
              render: (value: number) => money(value),
            },
            {
              title: '未结算',
              dataIndex: 'unsettledCents',
              width: 130,
              render: (value: number) => money(value),
            },
            {
              title: '状态',
              dataIndex: 'status',
              width: 100,
              render: (value: string) => (
                <Tag color={value === 'active' ? 'green' : 'orange'}>
                  {value === 'active' ? '启用' : '暂停'}
                </Tag>
              ),
            },
            {
              title: '操作',
              width: 180,
              render: (_value, publisher) => (
                <Space size={6}>
                  <Popconfirm
                    title="结算该发布者全部未结算分成？"
                    description="只标记账本，不触发支付。"
                    okText="结算"
                    cancelText="取消"
                    onConfirm={() => void settle(publisher)}
                  >
                    <Button size="small" loading={busy === publisher.id}>
                      结算
                    </Button>
                  </Popconfirm>
                  <Button
                    size="small"
                    loading={busy === publisher.id}
                    onClick={() => void toggle(publisher)}
                  >
                    {publisher.status === 'active' ? '暂停' : '启用'}
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={createOpen}
        title="创建发布者"
        okText="创建"
        cancelText="取消"
        confirmLoading={creating}
        onOk={() => form.submit()}
        onCancel={() => setCreateOpen(false)}
        destroyOnHidden
      >
        <Form<PublisherFormValues>
          form={form}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void submit(values)}
        >
          <Form.Item
            label="发布者名称"
            name="name"
            rules={[{ required: true, message: '请填写发布者名称' }]}
          >
            <Input />
          </Form.Item>
          <Form.Item
            label="联系邮箱"
            name="email"
            rules={[{ required: true, type: 'email', message: '请填写联系邮箱' }]}
          >
            <Input />
          </Form.Item>
          <Form.Item label="分成比例 %" name="revenueSharePercent">
            <InputNumber min={0} max={100} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item label="结算备注" name="payoutNote">
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
