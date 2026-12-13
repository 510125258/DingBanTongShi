import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Flex,
  Input,
  InputNumber,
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
  deleteArtifact,
  downloadArtifact,
  fetchArtifactAudit,
  fetchArtifacts,
  fetchEvidenceRetention,
  fetchSummaries,
  setArtifactRedaction,
  updateEvidenceRetention,
  type OrgArtifact,
  type OrgAuditEvent,
  type OrgSummary,
} from '../api';

function formatTime(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN');
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

export function SummariesPage() {
  const { message } = AntdApp.useApp();
  const [summaries, setSummaries] = useState<OrgSummary[]>([]);
  const [artifacts, setArtifacts] = useState<OrgArtifact[]>([]);
  const [retention, setRetention] = useState(30);
  const [kind, setKind] = useState('');
  const [redaction, setRedaction] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [audit, setAudit] = useState<{ artifact: OrgArtifact; events: OrgAuditEvent[] } | null>(
    null,
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextSummaries, nextArtifacts, nextRetention] = await Promise.all([
        fetchSummaries(),
        fetchArtifacts(),
        fetchEvidenceRetention(),
      ]);
      setSummaries(nextSummaries);
      setArtifacts(nextArtifacts);
      setRetention(nextRetention.retentionDays);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visibleArtifacts = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return artifacts.filter((artifact) => {
      if (kind && artifact.kind !== kind) return false;
      if (redaction && artifact.redaction !== redaction) return false;
      if (!keyword) return true;
      return artifact.filename.toLowerCase().includes(keyword);
    });
  }, [artifacts, kind, query, redaction]);

  async function saveRetention(): Promise<void> {
    setBusy('retention');
    try {
      const next = await updateEvidenceRetention(retention);
      setRetention(next.retentionDays);
      message.success('保留天数已更新');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  }

  async function toggleRedaction(artifact: OrgArtifact): Promise<void> {
    setBusy(artifact.id);
    try {
      await setArtifactRedaction(
        artifact.id,
        artifact.redaction === 'redacted' ? 'none' : 'redacted',
      );
      await load();
      message.success('脱敏状态已更新');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  }

  async function download(artifact: OrgArtifact): Promise<void> {
    setBusy(artifact.id);
    try {
      const blob = await downloadArtifact(artifact.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = artifact.filename;
      link.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  }

  async function remove(artifact: OrgArtifact): Promise<void> {
    setBusy(artifact.id);
    try {
      await deleteArtifact(artifact.id);
      await load();
      message.success('证据已删除');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  }

  async function openAudit(artifact: OrgArtifact): Promise<void> {
    setBusy(artifact.id);
    try {
      setAudit({ artifact, events: await fetchArtifactAudit(artifact.id) });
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
            运行摘要
          </Typography.Title>
          <Typography.Text type="secondary">
            运行摘要、失败证据、脱敏状态和证据保留策略。
          </Typography.Text>
        </div>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
          刷新
        </Button>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card title="运行摘要">
        <Table<OrgSummary>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={summaries}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          columns={[
            { title: '任务', dataIndex: 'taskName' },
            {
              title: '状态',
              dataIndex: 'status',
              width: 100,
              render: (value: string) => (
                <Tag color={value === 'success' ? 'green' : value === 'failed' ? 'red' : 'default'}>
                  {value === 'success' ? '成功' : value === 'failed' ? '失败' : '已取消'}
                </Tag>
              ),
            },
            {
              title: '开始时间',
              dataIndex: 'startedAt',
              width: 170,
              render: (value: string) => formatTime(value),
            },
            {
              title: '耗时',
              dataIndex: 'durationMs',
              width: 100,
              render: (value: number) => `${(value / 1000).toFixed(1)}s`,
            },
            { title: '触发方式', dataIndex: 'trigger', width: 120 },
            {
              title: '错误码',
              dataIndex: 'errorCode',
              width: 170,
              render: (value: string | null) => value || '—',
            },
          ]}
        />
      </Card>

      <Card
        title="运行证据"
        extra={
          <Space>
            <Typography.Text type="secondary">证据保留天数</Typography.Text>
            <InputNumber
              min={1}
              max={3650}
              value={retention}
              onChange={(value) => setRetention(Number(value) || 30)}
            />
            <Button loading={busy === 'retention'} onClick={() => void saveRetention()}>
              保存
            </Button>
          </Space>
        }
      >
        <Flex wrap gap={8} style={{ marginBottom: 12 }}>
          <Input.Search
            allowClear
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索文件名"
            style={{ width: 240 }}
          />
          <Select
            value={kind}
            style={{ width: 140 }}
            onChange={setKind}
            options={[
              { value: '', label: '全部类型' },
              { value: 'screenshot', label: '失败截图' },
              { value: 'diagnostic', label: '诊断包' },
              { value: 'other', label: '其他' },
            ]}
          />
          <Select
            value={redaction}
            style={{ width: 150 }}
            onChange={setRedaction}
            options={[
              { value: '', label: '全部脱敏状态' },
              { value: 'none', label: '未脱敏' },
              { value: 'pending', label: '待脱敏' },
              { value: 'redacted', label: '已脱敏' },
            ]}
          />
        </Flex>
        <Table<OrgArtifact>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={visibleArtifacts}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          scroll={{ x: 1100 }}
          columns={[
            { title: '文件', dataIndex: 'filename', width: 240 },
            {
              title: '类型',
              dataIndex: 'kind',
              width: 110,
              render: (value: string) =>
                value === 'screenshot' ? '失败截图' : value === 'diagnostic' ? '诊断包' : '其他',
            },
            {
              title: '脱敏',
              dataIndex: 'redaction',
              width: 100,
              render: (value: string) => (
                <Tag
                  color={
                    value === 'redacted' ? 'green' : value === 'pending' ? 'orange' : 'default'
                  }
                >
                  {value === 'redacted' ? '已脱敏' : value === 'pending' ? '待脱敏' : '未脱敏'}
                </Tag>
              ),
            },
            {
              title: '大小',
              dataIndex: 'size',
              width: 100,
              render: (value: number) => formatBytes(value),
            },
            {
              title: '上传时间',
              dataIndex: 'createdAt',
              width: 170,
              render: (value: string) => formatTime(value),
            },
            {
              title: '操作',
              width: 360,
              render: (_value, artifact) => (
                <Space size={6}>
                  <Button
                    size="small"
                    loading={busy === artifact.id}
                    onClick={() => void download(artifact)}
                  >
                    下载
                  </Button>
                  <Button
                    size="small"
                    loading={busy === artifact.id}
                    onClick={() => void toggleRedaction(artifact)}
                  >
                    {artifact.redaction === 'redacted' ? '取消脱敏' : '标记脱敏'}
                  </Button>
                  <Button
                    size="small"
                    loading={busy === artifact.id}
                    onClick={() => void openAudit(artifact)}
                  >
                    访问日志
                  </Button>
                  <Popconfirm
                    title={`删除「${artifact.filename}」？`}
                    okText="删除"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => void remove(artifact)}
                  >
                    <Button danger size="small" loading={busy === artifact.id}>
                      删除
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={audit !== null}
        width={760}
        title={`访问日志 · ${audit?.artifact.filename ?? ''}`}
        footer={
          <Button type="primary" onClick={() => setAudit(null)}>
            关闭
          </Button>
        }
        onCancel={() => setAudit(null)}
        destroyOnHidden
      >
        <Table<OrgAuditEvent>
          size="small"
          rowKey="id"
          pagination={false}
          dataSource={audit?.events ?? []}
          columns={[
            {
              title: '时间',
              dataIndex: 'createdAt',
              width: 170,
              render: (value: string) => formatTime(value),
            },
            { title: '操作者', dataIndex: 'actor', width: 180 },
            { title: '动作', dataIndex: 'action' },
          ]}
        />
      </Modal>
    </Space>
  );
}
