import { useCallback, useEffect, useMemo, useState } from 'react';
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
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';

import {
  createRelease,
  fetchContent,
  fetchReleases,
  releaseAction,
  type OrgContent,
  type OrgRelease,
  type ReleaseEnvironment,
} from '../api';

const ENVIRONMENTS: Array<{ value: ReleaseEnvironment; label: string }> = [
  { value: 'dev', label: '开发' },
  { value: 'test', label: '测试' },
  { value: 'prod', label: '生产' },
];

function environmentLabel(value: ReleaseEnvironment): string {
  return ENVIRONMENTS.find((item) => item.value === value)?.label ?? value;
}

function statusTag(status: OrgRelease['status']) {
  if (status === 'deployed') return <Tag color="green">已部署</Tag>;
  if (status === 'approved') return <Tag color="blue">已批准</Tag>;
  if (status === 'rejected') return <Tag color="red">已拒绝</Tag>;
  if (status === 'canary') return <Tag color="gold">灰度中</Tag>;
  if (status === 'superseded') return <Tag>已被替换</Tag>;
  return <Tag color="orange">待审批</Tag>;
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN');
}

interface ReleaseFormValues {
  contentId: string;
  environment: ReleaseEnvironment;
  notes?: string;
}

export function ReleasesPage() {
  const { message } = AntdApp.useApp();
  const [releases, setReleases] = useState<OrgRelease[]>([]);
  const [content, setContent] = useState<OrgContent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState('');
  const [canaryPercent, setCanaryPercent] = useState(10);
  const [form] = Form.useForm<ReleaseFormValues>();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextReleases, nextContent] = await Promise.all([fetchReleases(), fetchContent()]);
      setReleases(nextReleases);
      setContent(nextContent);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const templates = useMemo(
    () =>
      content.filter(
        (item) =>
          item.type === 'template' ||
          item.type === 'workflow' ||
          (item.payload &&
            typeof item.payload === 'object' &&
            'workflow' in (item.payload as Record<string, unknown>)),
      ),
    [content],
  );

  async function submit(values: ReleaseFormValues): Promise<void> {
    const selected = templates.find((item) => item.id === values.contentId);
    if (!selected) {
      message.error('请选择已发布任务');
      return;
    }
    const payloadObject =
      selected.payload && typeof selected.payload === 'object'
        ? (selected.payload as Record<string, unknown>)
        : {};
    const workflow =
      payloadObject.workflow && typeof payloadObject.workflow === 'object'
        ? (payloadObject.workflow as Record<string, unknown>)
        : payloadObject;
    setCreating(true);
    try {
      await createRelease({
        workflowId: typeof workflow.workflowId === 'string' ? workflow.workflowId : selected.id,
        workflowName: selected.name,
        environment: values.environment,
        payload: workflow,
        ...(values.notes?.trim() ? { notes: values.notes.trim() } : {}),
      });
      setCreateOpen(false);
      form.resetFields();
      await load();
      message.success('已提交发布审批');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setCreating(false);
    }
  }

  async function act(
    release: OrgRelease,
    action: 'approve' | 'reject' | 'deploy' | 'rollback',
  ): Promise<void> {
    setBusy(release.id);
    try {
      await releaseAction(release.id, action, {
        ...(action === 'deploy' && release.status !== 'approved' ? { canaryPercent } : {}),
      });
      await load();
      message.success('发布状态已更新');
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
            发布与变更
          </Typography.Title>
          <Typography.Text type="secondary">
            将 Tauri 端上传的已发布任务提交审批、部署和回滚；执行仍然只在本机。
          </Typography.Text>
        </div>
        <Space>
          <InputNumber
            min={1}
            max={99}
            value={canaryPercent}
            onChange={(value) => setCanaryPercent(Number(value) || 10)}
            addonAfter="% 灰度"
          />
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              form.resetFields();
              form.setFieldsValue({ environment: 'dev' });
              setCreateOpen(true);
            }}
          >
            提交审批
          </Button>
        </Space>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card>
        <Table<OrgRelease>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={releases}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          scroll={{ x: 1180 }}
          columns={[
            {
              title: '工作流',
              width: 220,
              render: (_value, release) => (
                <Flex vertical gap={2}>
                  <Typography.Text strong>{release.workflowName}</Typography.Text>
                  <Typography.Text type="secondary">{release.workflowId}</Typography.Text>
                </Flex>
              ),
            },
            {
              title: '环境',
              dataIndex: 'environment',
              width: 100,
              render: (value: ReleaseEnvironment) => environmentLabel(value),
            },
            {
              title: '版本',
              dataIndex: 'version',
              width: 100,
              render: (value: number, release) =>
                release.status === 'canary'
                  ? `v${value} · ${release.rolloutPercent}%`
                  : `v${value}`,
            },
            {
              title: '状态',
              dataIndex: 'status',
              width: 120,
              render: (value: OrgRelease['status']) => statusTag(value),
            },
            {
              title: '提交人',
              dataIndex: 'requestedBy',
              width: 190,
            },
            {
              title: '提交时间',
              dataIndex: 'requestedAt',
              width: 170,
              render: (value: string) => formatTime(value),
            },
            {
              title: '操作',
              width: 260,
              render: (_value, release) => (
                <Space size={6}>
                  {release.status === 'pending' ? (
                    <>
                      <Button
                        type="primary"
                        size="small"
                        loading={busy === release.id}
                        onClick={() => void act(release, 'approve')}
                      >
                        批准
                      </Button>
                      <Button
                        danger
                        size="small"
                        loading={busy === release.id}
                        onClick={() => void act(release, 'reject')}
                      >
                        拒绝
                      </Button>
                    </>
                  ) : null}
                  {release.status === 'approved' || release.status === 'canary' ? (
                    <Button
                      type="primary"
                      size="small"
                      loading={busy === release.id}
                      onClick={() => void act(release, 'deploy')}
                    >
                      部署
                    </Button>
                  ) : null}
                  {release.status === 'superseded' ? (
                    <Button
                      size="small"
                      loading={busy === release.id}
                      onClick={() => void act(release, 'rollback')}
                    >
                      回滚
                    </Button>
                  ) : null}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={createOpen}
        title="提交发布审批"
        okText="提交"
        cancelText="取消"
        confirmLoading={creating}
        onOk={() => form.submit()}
        onCancel={() => setCreateOpen(false)}
        destroyOnHidden
      >
        <Form<ReleaseFormValues>
          form={form}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void submit(values)}
        >
          <Form.Item
            label="已发布任务"
            name="contentId"
            rules={[{ required: true, message: '请选择已发布任务' }]}
          >
            <Select
              placeholder="从 Tauri 端上传的已发布任务中选择"
              options={templates.map((item) => ({
                value: item.id,
                label: `${item.name} · v${item.version}`,
              }))}
            />
          </Form.Item>
          <Form.Item label="环境" name="environment">
            <Select options={ENVIRONMENTS} />
          </Form.Item>
          <Form.Item label="发布说明" name="notes">
            <Input.TextArea rows={4} />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
