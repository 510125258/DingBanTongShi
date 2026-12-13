import {
  App as AntdApp,
  Alert,
  Empty,
  Flex,
  Form,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { useCallback, useEffect, useState } from 'react';

import {
  approveOrgRelease,
  createOrgRelease,
  deployOrgRelease,
  fetchOrgReleases,
  rejectOrgRelease,
  rollbackOrgRelease,
  type CloudAdminSession,
  type OrgRelease,
  type ReleaseEnvironment,
} from '../cloud/cloudClient';
import { UiButton, UiCard, UiInput } from '../ui/antd';
import { useRuntime } from './RuntimeContext';
import { t } from '../i18n';

interface OrgReleasesPanelProps {
  session: CloudAdminSession;
}

const ENVIRONMENTS = [
  { value: 'dev', labelKey: 'ui.runtime.orgReleasesPanel.development' },
  { value: 'test', labelKey: 'ui.runtime.orgReleasesPanel.test' },
  { value: 'prod', labelKey: 'ui.runtime.orgReleasesPanel.production' },
] as const;

function statusColor(status: OrgRelease['status']): string {
  if (status === 'deployed') return 'green';
  if (status === 'canary') return 'gold';
  if (status === 'approved') return 'blue';
  if (status === 'rejected') return 'red';
  if (status === 'superseded') return 'default';
  return 'orange';
}

function statusLabel(status: OrgRelease['status']): string {
  if (status === 'deployed') return t('ui.runtime.orgReleasesPanel.deployed');
  if (status === 'canary') return t('ui.runtime.orgReleasesPanel.canary');
  if (status === 'approved') return t('ui.runtime.orgReleasesPanel.approved');
  if (status === 'rejected') return t('ui.runtime.orgReleasesPanel.rejected');
  if (status === 'superseded') return t('ui.runtime.orgReleasesPanel.superseded');
  return t('ui.runtime.orgReleasesPanel.pendingApproval');
}

function environmentLabel(environment: ReleaseEnvironment): string {
  if (environment === 'dev') return t('ui.runtime.orgReleasesPanel.development');
  if (environment === 'test') return t('ui.runtime.orgReleasesPanel.test');
  return t('ui.runtime.orgReleasesPanel.production');
}

export function OrgReleasesPanel({ session }: OrgReleasesPanelProps) {
  const { message } = AntdApp.useApp();
  const runtime = useRuntime();
  const [releases, setReleases] = useState<OrgRelease[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedTaskId, setSelectedTaskId] = useState('');
  const [environment, setEnvironment] = useState<ReleaseEnvironment>('dev');
  const [notes, setNotes] = useState('');
  const [filterEnvironment, setFilterEnvironment] = useState<ReleaseEnvironment | undefined>();
  const [canaryPercent, setCanaryPercent] = useState('');
  const canSubmit = ['owner', 'admin', 'member', 'consultant'].includes(session.user.role);
  const canApprove = session.user.role === 'owner' || session.user.role === 'admin';
  const canDeploy = canApprove;

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setReleases(
        await fetchOrgReleases(session, {
          ...(filterEnvironment ? { environment: filterEnvironment } : {}),
        }),
      );
    } catch (cause) {
      setError(t('ui.runtime.orgReleasesPanel.failedToLoadReleases', { value: String(cause) }));
    } finally {
      setLoading(false);
    }
  }, [filterEnvironment, session]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!selectedTaskId && runtime.tasks[0]) {
      setSelectedTaskId(runtime.tasks[0].id);
    }
  }, [runtime.tasks, selectedTaskId]);

  async function submit(): Promise<void> {
    const task = runtime.tasks.find((item) => item.id === selectedTaskId);
    if (!task) {
      message.warning(t('ui.runtime.orgReleasesPanel.pleaseSelectATask'));
      return;
    }
    try {
      await createOrgRelease(session, {
        workflowId: task.workflow.workflowId,
        workflowName: task.name,
        environment,
        payload: task.workflow as unknown as Record<string, unknown>,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      setNotes('');
      await load();
      message.success(t('ui.runtime.orgReleasesPanel.releaseSubmitted'));
    } catch (cause) {
      message.error(
        t('ui.runtime.orgReleasesPanel.failedToSubmitRelease', { value: String(cause) }),
      );
    }
  }

  async function runAction(
    action: 'approve' | 'reject' | 'deploy' | 'rollback',
    release: OrgRelease,
  ): Promise<void> {
    try {
      if (action === 'approve') await approveOrgRelease(session, release.id);
      if (action === 'reject') await rejectOrgRelease(session, release.id);
      if (action === 'deploy') {
        const percent = Number(canaryPercent);
        await deployOrgRelease(
          session,
          release.id,
          Number.isFinite(percent) && percent >= 1 && percent <= 99 ? percent : undefined,
        );
      }
      if (action === 'rollback') await rollbackOrgRelease(session, release.id);
      await load();
      message.success(t('ui.runtime.orgReleasesPanel.releaseUpdated'));
    } catch (cause) {
      message.error(
        t('ui.runtime.orgReleasesPanel.failedToUpdateRelease', { value: String(cause) }),
      );
    }
  }

  return (
    <Space
      orientation="vertical"
      size="middle"
      className="org-releases-panel"
      style={{ width: '100%' }}
    >
      <UiCard>
        <Flex align="flex-start" justify="space-between" gap={12} wrap>
          <div>
            <Typography.Title level={2}>{t('ui.runtime.orgReleasesPanel.title')}</Typography.Title>
            <Typography.Paragraph type="secondary">
              {t('ui.runtime.orgReleasesPanel.description')}
            </Typography.Paragraph>
          </div>
        </Flex>

        {error ? <Alert type="error" showIcon title={error} /> : null}

        <Typography.Title level={3} className="panel-block-title">
          {t('ui.runtime.orgReleasesPanel.submitReleaseTitle')}
        </Typography.Title>
        <Form layout="vertical">
          <div className="release-form-grid">
            <Form.Item required label={t('ui.runtime.orgReleasesPanel.selectTask')}>
              <Select
                value={selectedTaskId || undefined}
                onChange={setSelectedTaskId}
                placeholder={t('ui.runtime.orgReleasesPanel.selectTask')}
                options={runtime.tasks.map((task) => ({
                  value: task.id,
                  label: task.name,
                }))}
              />
            </Form.Item>
            <Form.Item required label={t('ui.runtime.orgReleasesPanel.environment')}>
              <Select
                value={environment}
                onChange={(value) => setEnvironment(value)}
                options={ENVIRONMENTS.map((item) => ({
                  value: item.value,
                  label: t(item.labelKey),
                }))}
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.orgReleasesPanel.releaseNotes')}>
              <UiInput
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder={t('ui.runtime.orgReleasesPanel.releaseNotesOptional')}
                aria-label={t('ui.runtime.orgReleasesPanel.releaseNotes')}
              />
            </Form.Item>
          </div>
          <div className="release-form-actions">
            <UiButton
              type="button"
              className="primary"
              disabled={!canSubmit}
              onClick={() => void submit()}
            >
              {t('ui.runtime.orgReleasesPanel.submitForApproval')}
            </UiButton>
          </div>
        </Form>
      </UiCard>

      <UiCard>
        <Flex align="flex-start" justify="space-between" gap={12} wrap>
          <div>
            <Typography.Title level={2}>
              {t('ui.runtime.orgReleasesPanel.releasesTitle')}
            </Typography.Title>
            <Typography.Paragraph type="secondary">
              {t('ui.runtime.orgReleasesPanel.releasesDescription')}
            </Typography.Paragraph>
          </div>
          <Tag>{releases.length}</Tag>
        </Flex>

        <div className="release-toolbar">
          <div className="release-toolbar-field">
            <span className="release-toolbar-label">
              {t('ui.runtime.orgReleasesPanel.filterByEnvironment')}
            </span>
            <Select
              allowClear
              value={filterEnvironment}
              onChange={(value) => setFilterEnvironment(value)}
              placeholder={t('ui.runtime.orgReleasesPanel.filterByEnvironment')}
              options={ENVIRONMENTS.map((item) => ({
                value: item.value,
                label: t(item.labelKey),
              }))}
            />
          </div>
          <div className="release-toolbar-field">
            <span className="release-toolbar-label">
              {t('ui.runtime.orgReleasesPanel.canaryPercentDeploy')}
            </span>
            <UiInput
              value={canaryPercent}
              onChange={(event) => setCanaryPercent(event.target.value)}
              placeholder={t('ui.runtime.orgReleasesPanel.canaryPercentOptional')}
              aria-label={t('ui.runtime.orgReleasesPanel.canaryPercent')}
            />
          </div>
          <div className="release-toolbar-actions">
            <UiButton type="button" className="secondary" onClick={() => void load()}>
              {t('ui.runtime.orgReleasesPanel.refresh')}
            </UiButton>
          </div>
        </div>

        {releases.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t('ui.runtime.orgReleasesPanel.noReleasesYet')}
          />
        ) : (
          <Table<OrgRelease>
            rowKey="id"
            size="small"
            loading={loading}
            dataSource={releases}
            pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
            scroll={{ x: 1050 }}
            columns={[
              {
                title: t('ui.runtime.orgReleasesPanel.environment'),
                dataIndex: 'environment',
                width: 90,
                render: (value: ReleaseEnvironment) => (
                  <Tag color="geekblue">{environmentLabel(value)}</Tag>
                ),
              },
              {
                title: t('ui.runtime.orgReleasesPanel.workflow'),
                dataIndex: 'workflowName',
                render: (value: string, release) => (
                  <Space orientation="vertical" size={0}>
                    <Typography.Text strong>{value}</Typography.Text>
                    <Typography.Text type="secondary">{release.workflowId}</Typography.Text>
                  </Space>
                ),
              },
              {
                title: t('ui.runtime.orgReleasesPanel.version'),
                dataIndex: 'version',
                width: 80,
                render: (value: number, release) =>
                  release.status === 'canary'
                    ? `v${value} · ${release.rolloutPercent}%`
                    : `v${value}`,
              },
              {
                title: t('ui.runtime.orgReleasesPanel.status'),
                dataIndex: 'status',
                width: 110,
                render: (value: OrgRelease['status']) => (
                  <Tag color={statusColor(value)}>{statusLabel(value)}</Tag>
                ),
              },
              {
                title: t('ui.runtime.orgReleasesPanel.checksum'),
                dataIndex: 'checksum',
                width: 120,
                render: (value: string) => (
                  <Typography.Text code>{value.slice(0, 10)}</Typography.Text>
                ),
              },
              {
                title: t('ui.runtime.orgReleasesPanel.requester'),
                dataIndex: 'requestedBy',
                width: 180,
              },
              {
                title: t('ui.runtime.orgReleasesPanel.requestedAt'),
                dataIndex: 'requestedAt',
                width: 165,
                render: (value: string) => new Date(value).toLocaleString(),
              },
              {
                title: t('ui.runtime.orgReleasesPanel.actions'),
                width: 240,
                render: (_value, release) => (
                  <Space wrap>
                    {release.status === 'pending' && canApprove ? (
                      <>
                        <UiButton
                          type="button"
                          className="primary small"
                          onClick={() => void runAction('approve', release)}
                        >
                          {t('ui.runtime.orgReleasesPanel.approve')}
                        </UiButton>
                        <UiButton
                          type="button"
                          className="danger small"
                          onClick={() => void runAction('reject', release)}
                        >
                          {t('ui.runtime.orgReleasesPanel.reject')}
                        </UiButton>
                      </>
                    ) : null}
                    {(release.status === 'approved' || release.status === 'canary') && canDeploy ? (
                      <UiButton
                        type="button"
                        className="primary small"
                        onClick={() => void runAction('deploy', release)}
                      >
                        {t('ui.runtime.orgReleasesPanel.deploy')}
                      </UiButton>
                    ) : null}
                    {release.status === 'superseded' && canDeploy ? (
                      <UiButton
                        type="button"
                        className="secondary small"
                        onClick={() => void runAction('rollback', release)}
                      >
                        {t('ui.runtime.orgReleasesPanel.rollbackToThisVersion')}
                      </UiButton>
                    ) : null}
                  </Space>
                ),
              },
            ]}
          />
        )}
      </UiCard>
    </Space>
  );
}
