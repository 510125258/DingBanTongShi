import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Col,
  Descriptions,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import {
  PauseCircleOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons';

import {
  addQueueItem,
  cancelQueueItem,
  changeQueueStatus,
  createQueue,
  fetchQueueItems,
  fetchQueues,
  fetchRobotGroups,
  retryQueueItem,
  type OrgQueueItem,
  type OrgRobotGroup,
  type OrgWorkQueue,
} from '../api';

const CAPABILITIES = [
  { value: 'browser', label: '浏览器' },
  { value: 'desktop', label: '桌面软件' },
  { value: 'data', label: '数据处理' },
  { value: 'file', label: '文件操作' },
  { value: 'ocr', label: '图像识别' },
  { value: 'excel', label: 'Excel' },
];

function statusTag(status: OrgQueueItem['status']) {
  if (status === 'success') return <Tag color="green">成功</Tag>;
  if (status === 'failed') return <Tag color="red">失败</Tag>;
  if (status === 'processing') return <Tag color="blue">处理中</Tag>;
  if (status === 'dead_letter') return <Tag color="magenta">死信</Tag>;
  if (status === 'cancelled') return <Tag>已取消</Tag>;
  return <Tag color="orange">待处理</Tag>;
}

function formatTime(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN');
}

interface QueueFormValues {
  name: string;
  description?: string;
  robotGroupId?: string;
  requiredCapabilities?: string[];
  requiredMinVersion?: string;
}

interface ItemFormValues {
  reference?: string;
  priority?: number;
  payload: string;
}

export function QueuesPage() {
  const { message } = AntdApp.useApp();
  const [queues, setQueues] = useState<OrgWorkQueue[]>([]);
  const [groups, setGroups] = useState<OrgRobotGroup[]>([]);
  const [queueId, setQueueId] = useState('');
  const [items, setItems] = useState<OrgQueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [error, setError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [detail, setDetail] = useState<OrgQueueItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyItem, setBusyItem] = useState('');
  const [queueForm] = Form.useForm<QueueFormValues>();
  const [itemForm] = Form.useForm<ItemFormValues>();

  const selected = queues.find((queue) => queue.id === queueId) ?? null;

  const loadQueues = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextQueues, nextGroups] = await Promise.all([fetchQueues(), fetchRobotGroups()]);
      setQueues(nextQueues);
      setGroups(nextGroups);
      setQueueId((current) =>
        nextQueues.some((queue) => queue.id === current) ? current : (nextQueues[0]?.id ?? ''),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadItems = useCallback(async (id: string) => {
    if (!id) {
      setItems([]);
      return;
    }
    setItemsLoading(true);
    try {
      setItems(await fetchQueueItems(id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setItemsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadQueues();
  }, [loadQueues]);

  useEffect(() => {
    void loadItems(queueId);
  }, [loadItems, queueId]);

  async function submitQueue(values: QueueFormValues): Promise<void> {
    setBusy(true);
    try {
      const queue = await createQueue({
        name: values.name.trim(),
        description: values.description?.trim(),
        robotGroupId: values.robotGroupId || null,
        requiredCapabilities: values.requiredCapabilities ?? [],
        requiredMinVersion: values.requiredMinVersion?.trim() ?? '',
      });
      setCreateOpen(false);
      queueForm.resetFields();
      setQueueId(queue.id);
      await loadQueues();
      message.success(`已创建队列「${queue.name}」`);
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function toggleQueue(): Promise<void> {
    if (!selected) {
      return;
    }
    setBusy(true);
    try {
      await changeQueueStatus(selected.id, selected.status === 'active' ? 'paused' : 'active');
      await loadQueues();
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function submitItem(values: ItemFormValues): Promise<void> {
    if (!selected) {
      return;
    }
    let payload: Record<string, unknown>;
    try {
      const parsed = JSON.parse(values.payload || '{}') as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('payload 必须是 JSON 对象');
      }
      payload = parsed as Record<string, unknown>;
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : 'payload 不是有效 JSON');
      return;
    }
    setBusy(true);
    try {
      await addQueueItem(selected.id, {
        payload,
        ...(values.reference?.trim() ? { reference: values.reference.trim() } : {}),
        priority: values.priority ?? 0,
      });
      setAddOpen(false);
      itemForm.resetFields();
      await Promise.all([loadQueues(), loadItems(selected.id)]);
      message.success('队列项已添加');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function retry(item: OrgQueueItem): Promise<void> {
    setBusyItem(item.id);
    try {
      await retryQueueItem(item.id);
      await Promise.all([loadQueues(), loadItems(item.queueId)]);
      message.success('已重新加入队列');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyItem('');
    }
  }

  async function cancel(item: OrgQueueItem): Promise<void> {
    setBusyItem(item.id);
    try {
      await cancelQueueItem(item.id);
      await Promise.all([loadQueues(), loadItems(item.queueId)]);
      message.success('队列项已取消');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyItem('');
    }
  }

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Flex align="flex-start" justify="space-between" gap={16} wrap>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            工作队列
          </Typography.Title>
          <Typography.Text type="secondary">
            创建队列和待处理事项，机器人通过领取接口消费。
          </Typography.Text>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void loadQueues()}>
            刷新
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              queueForm.resetFields();
              setCreateOpen(true);
            }}
          >
            新建队列
          </Button>
        </Space>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card>
        <Flex align="center" justify="space-between" gap={12} wrap>
          <Space>
            <Select
              value={queueId || undefined}
              style={{ width: 280 }}
              placeholder="选择工作队列"
              options={queues.map((queue) => ({
                value: queue.id,
                label: `${queue.name}（待处理 ${queue.stats.pending}）`,
              }))}
              onChange={setQueueId}
            />
            {selected ? (
              <Tag color={selected.status === 'active' ? 'green' : 'orange'}>
                {selected.status === 'active' ? '运行中' : '已暂停'}
              </Tag>
            ) : null}
          </Space>
          {selected ? (
            <Space>
              <Button
                icon={
                  selected.status === 'active' ? <PauseCircleOutlined /> : <PlayCircleOutlined />
                }
                loading={busy}
                onClick={() => void toggleQueue()}
              >
                {selected.status === 'active' ? '暂停队列' : '启用队列'}
              </Button>
              <Button type="primary" icon={<PlusOutlined />} onClick={() => setAddOpen(true)}>
                添加队列项
              </Button>
            </Space>
          ) : null}
        </Flex>
      </Card>

      {selected ? (
        <>
          <Row gutter={[16, 16]}>
            {[
              ['总数', selected.stats.total],
              ['待处理', selected.stats.pending],
              ['处理中', selected.stats.processing],
              ['成功', selected.stats.success],
              ['失败', selected.stats.failed],
              ['死信', selected.stats.deadLetter],
            ].map(([label, value]) => (
              <Col xs={12} md={8} xl={4} key={String(label)}>
                <Card>
                  <Statistic title={label} value={Number(value)} />
                </Card>
              </Col>
            ))}
          </Row>

          <Card
            title="队列事项"
            extra={
              <Typography.Text type="secondary">
                {selected.requiredCapabilities.length
                  ? `所需能力：${selected.requiredCapabilities.join(' / ')}`
                  : '不限能力'}
              </Typography.Text>
            }
          >
            <Table<OrgQueueItem>
              size="small"
              rowKey="id"
              loading={itemsLoading}
              dataSource={items}
              pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
              scroll={{ x: 980 }}
              columns={[
                {
                  title: '业务单号',
                  dataIndex: 'reference',
                  render: (value: string | null, item) => value || item.id,
                },
                { title: '状态', dataIndex: 'status', width: 100, render: statusTag },
                { title: '优先级', dataIndex: 'priority', width: 90 },
                {
                  title: '尝试',
                  dataIndex: 'attempts',
                  width: 90,
                  render: (value: number, item) => `${value}/${item.maxAttempts}`,
                },
                {
                  title: '机器人',
                  dataIndex: 'robotId',
                  width: 160,
                  render: (value: string | null) => value || '—',
                },
                {
                  title: '更新时间',
                  dataIndex: 'updatedAt',
                  width: 170,
                  render: (value: string) => formatTime(value),
                },
                {
                  title: '操作',
                  width: 220,
                  render: (_value, item) => (
                    <Space size={6}>
                      <Button size="small" onClick={() => setDetail(item)}>
                        详情
                      </Button>
                      {item.status === 'failed' || item.status === 'cancelled' ? (
                        <Button
                          type="primary"
                          size="small"
                          loading={busyItem === item.id}
                          onClick={() => void retry(item)}
                        >
                          重试
                        </Button>
                      ) : null}
                      {item.status === 'pending' || item.status === 'failed' ? (
                        <Button
                          danger
                          size="small"
                          loading={busyItem === item.id}
                          onClick={() => void cancel(item)}
                        >
                          取消
                        </Button>
                      ) : null}
                    </Space>
                  ),
                },
              ]}
            />
          </Card>
        </>
      ) : (
        <Card>
          <Typography.Text type="secondary">还没有工作队列，先创建一个。</Typography.Text>
        </Card>
      )}

      <Modal
        open={createOpen}
        title="新建队列"
        okText="创建"
        cancelText="取消"
        confirmLoading={busy}
        onOk={() => queueForm.submit()}
        onCancel={() => setCreateOpen(false)}
        destroyOnHidden
      >
        <Form<QueueFormValues>
          form={queueForm}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void submitQueue(values)}
        >
          <Form.Item
            label="队列名称"
            name="name"
            rules={[{ required: true, message: '请填写队列名称' }]}
          >
            <Input placeholder="例如：订单处理队列" />
          </Form.Item>
          <Form.Item label="说明" name="description">
            <Input placeholder="可选" />
          </Form.Item>
          <Form.Item label="机器人组" name="robotGroupId">
            <Select
              allowClear
              placeholder="可选"
              options={groups.map((group) => ({ value: group.id, label: group.name }))}
            />
          </Form.Item>
          <Form.Item label="所需能力" name="requiredCapabilities">
            <Select mode="multiple" allowClear placeholder="可选" options={CAPABILITIES} />
          </Form.Item>
          <Form.Item label="最低客户端版本" name="requiredMinVersion">
            <Input placeholder="可选，例如 1.0.0" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={addOpen}
        title="添加队列项"
        okText="添加"
        cancelText="取消"
        confirmLoading={busy}
        onOk={() => itemForm.submit()}
        onCancel={() => setAddOpen(false)}
        destroyOnHidden
      >
        <Form<ItemFormValues>
          form={itemForm}
          layout="vertical"
          requiredMark="optional"
          initialValues={{ priority: 0, payload: '{}' }}
          onFinish={(values) => void submitItem(values)}
        >
          <Form.Item label="业务单号" name="reference">
            <Input placeholder="可选" />
          </Form.Item>
          <Form.Item label="优先级" name="priority">
            <InputNumber style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            label="Payload JSON"
            name="payload"
            rules={[{ required: true, message: '请填写 payload' }]}
          >
            <Input.TextArea rows={6} placeholder='{"orderNo":"SO-001"}' />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={detail !== null}
        width={760}
        title={`队列项 ${detail?.reference ?? detail?.id ?? ''}`}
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
            <Descriptions
              size="small"
              column={2}
              items={[
                { key: 'status', label: '状态', children: statusTag(detail.status) },
                { key: 'priority', label: '优先级', children: detail.priority },
                {
                  key: 'attempts',
                  label: '尝试',
                  children: `${detail.attempts}/${detail.maxAttempts}`,
                },
                { key: 'robot', label: '机器人', children: detail.robotId ?? '—' },
                {
                  key: 'created',
                  label: '创建时间',
                  children: formatTime(detail.createdAt),
                },
                {
                  key: 'updated',
                  label: '更新时间',
                  children: formatTime(detail.updatedAt),
                },
              ]}
            />
            {detail.lastError ? (
              <Alert type="error" showIcon title="最后一次错误" description={detail.lastError} />
            ) : null}
            <div>
              <Typography.Text strong>Payload</Typography.Text>
              <pre className="console-json">{JSON.stringify(detail.payload, null, 2)}</pre>
            </div>
            <div>
              <Typography.Text strong>执行结果</Typography.Text>
              <pre className="console-json">
                {detail.result == null ? '—' : JSON.stringify(detail.result, null, 2)}
              </pre>
            </div>
          </Space>
        ) : null}
      </Modal>
    </Space>
  );
}
