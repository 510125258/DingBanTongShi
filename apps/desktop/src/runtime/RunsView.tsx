import {
  Alert,
  App as AntdApp,
  Checkbox,
  Collapse,
  Empty,
  Flex,
  Image,
  List,
  Modal,
  Select,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import { UiButton, UiCard, UiInput } from '../ui/antd';
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

import { runsToCsv } from './runExport';
import { stepResumePlan } from './resume';

import { AiFailureHelp } from './AiFailureHelp';
import { RunDiagnosticsPanel } from './RunDiagnosticsPanel';
import { PageHeader } from '../ui/PageHeader';
import { loadCloudSession, uploadRunArtifact } from '../cloud/cloudClient';
import type { ExecutionStep, LocalRun } from './model';
import { useRuntime } from './RuntimeContext';
import { t, tData } from '../i18n';

function formatTime(value: string): string {
  try {
    return new Date(value).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return value;
  }
}

function statusLabel(status: string): string {
  if (status === 'success') return t('ui.runtime.runsView.complete');
  if (status === 'failed') return t('ui.runtime.runsView.failed');
  return t('ui.runtime.runsView.stopped');
}

function progressLabel(status: 'running' | 'success' | 'failed' | 'skipped'): string {
  if (status === 'running') return t('ui.runtime.runsView.executing');
  if (status === 'success') return t('ui.runtime.runsView.justCompleted');
  if (status === 'failed') return t('ui.runtime.runsView.executionFailed');
  return t('ui.runtime.runsView.skipped');
}

export type RunsTab = 'current' | 'history' | 'diagnostics';

const RUNS_TITLE_KEYS: Record<RunsTab, string> = {
  current: 'ui.runtime.runsView.tabCurrent',
  history: 'ui.runtime.runsView.tabHistory',
  diagnostics: 'ui.runtime.runsView.tabDiagnostics',
};

const RUNS_DESCRIPTION_KEYS: Record<RunsTab, string> = {
  current: 'ui.runtime.runsView.theSameBrowserIdentityCanOnlyRunOne',
  history: 'ui.runtime.runsView.historyDescription',
  diagnostics: 'ui.runtime.runsView.diagnosticsDescription',
};

export function RunsView({
  tab,
  onNavigate,
}: {
  tab: RunsTab;
  onNavigate: (tab: RunsTab) => void;
}) {
  const runtime = useRuntime();
  const { message } = AntdApp.useApp();
  const paused = runtime.pausedRun;
  const pausedScreenshot = paused
    ? [...paused.steps].reverse().find((step) => step.screenshot)?.screenshot
    : undefined;
  const pausedResume = paused ? stepResumePlan(paused) : null;
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'all' | 'success' | 'failed' | 'cancelled'>('all');
  const [cancelling, setCancelling] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);
  useEffect(() => {
    if (runtime.running.length === 0) {
      setCancelling([]);
    }
  }, [runtime.running]);
  const visibleRuns = runtime.runs.filter((run) => {
    if (query && !run.taskName.toLowerCase().includes(query.toLowerCase())) {
      return false;
    }
    return status === 'all' || run.status === status;
  });
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const todayRuns = runtime.runs.filter(
    (run) => new Date(run.startedAt).getTime() >= dayStart.getTime(),
  );
  const weekRuns = runtime.runs.filter(
    (run) => new Date(run.startedAt).getTime() >= Date.now() - 7 * 24 * 60 * 60 * 1000,
  );
  const weekSuccess = weekRuns.length
    ? `${Math.round(
        (weekRuns.filter((run) => run.status === 'success').length / weekRuns.length) * 100,
      )}%`
    : '—';
  const recentRuns = [...runtime.runs]
    .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
    .slice(0, 5);

  async function exportRuns(): Promise<void> {
    setExporting(true);
    try {
      const path = await invoke<string | null>('save_csv_file', {
        defaultName: `dingbantongshi-runs-${new Date().toISOString().slice(0, 10)}.csv`,
        text: runsToCsv(visibleRuns),
        title: t('ui.runtime.runsView.exportLocalRunLog'),
      });
      if (path) {
        message.success(t('ui.runtime.runsView.runRecordsExportedTo', { path: path }));
      }
    } catch (cause) {
      message.error(t('ui.runtime.runsView.failedToExportRunRecords', { value: String(cause) }));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="page">
      <PageHeader
        title={tData(RUNS_TITLE_KEYS[tab])}
        description={tData(RUNS_DESCRIPTION_KEYS[tab])}
        actions={
          <>
            <Checkbox
              checked={!runtime.offline}
              onChange={(event) => runtime.setOffline(!event.target.checked)}
            >
              {runtime.offline
                ? t('ui.runtime.runsView.offlineMode')
                : t('ui.runtime.runsView.online')}
            </Checkbox>
            {runtime.pendingSummaries > 0 ? (
              <Tag color="orange">
                {runtime.pendingSummaries} {t('ui.runtime.runsView.summaryToBeSubmitted')}
              </Tag>
            ) : null}
            <UiButton
              type="button"
              className="secondary"
              disabled={exporting || visibleRuns.length === 0}
              onClick={() => void exportRuns()}
            >
              {exporting
                ? t('ui.runtime.runsView.exporting')
                : t('ui.runtime.runsView.exportRunLog')}
            </UiButton>
          </>
        }
      />

      <div className="grid runs-stats">
        <UiCard className="stat-card">
          <Statistic title={t('ui.runtime.runsView.statRunning')} value={runtime.running.length} />
        </UiCard>
        <UiCard className="stat-card">
          <Statistic title={t('ui.runtime.runsView.statQueued')} value={runtime.queue.length} />
        </UiCard>
        <UiCard className="stat-card">
          <Statistic title={t('ui.runtime.runsView.statToday')} value={todayRuns.length} />
        </UiCard>
        <UiCard className="stat-card">
          <Statistic title={t('ui.runtime.runsView.statWeekSuccess')} value={weekSuccess} />
        </UiCard>
      </div>

      {tab === 'current' ? (
        <div className="runs-current-grid">
          <UiCard className="queue-card">
            <Flex align="center" justify="space-between" gap={12} className="card-head">
              <Typography.Title level={2}>{t('ui.runtime.runsView.runQueue')}</Typography.Title>
              <Tag>
                {runtime.queue.length} {t('ui.runtime.runsView.waiting')}
              </Tag>
            </Flex>
            {runtime.running.length > 0 ? (
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                {runtime.running.map((item) => {
                  const progress = item.runId ? runtime.liveProgress[item.runId] : undefined;
                  const stopping = item.runId ? cancelling.includes(item.runId) : false;
                  return (
                    <div key={item.id} className="active-run">
                      <Alert
                        type="info"
                        showIcon
                        icon={<Spin size="small" />}
                        title={t('ui.runtime.runsView.running', { taskName: item.taskName })}
                        description={
                          <>
                            {t('ui.runtime.runsView.startedWith')} {formatTime(item.requestedAt)}
                            {item.browserProfile
                              ? t('ui.runtime.runsView.browserIdentity', {
                                  browserProfile: item.browserProfile,
                                })
                              : ''}
                            {item.resumedFromCheckpoint
                              ? t('ui.runtime.runsView.resumedFromTheLastInterruptedStep')
                              : ''}
                            {progress ? (
                              <>
                                {' · '}
                                {progressLabel(progress.status)}：
                                {progress.title ?? progress.nodeId}
                              </>
                            ) : null}
                          </>
                        }
                      />
                      {progress?.variables && Object.keys(progress.variables).length > 0 ? (
                        <Collapse
                          size="small"
                          className="data-preview"
                          style={{ marginTop: 12 }}
                          items={[
                            {
                              key: 'live-variables',
                              label: t('ui.runtime.runsView.liveVariablesMasked', {
                                length: Object.keys(progress.variables).length,
                              }),
                              children: <pre>{JSON.stringify(progress.variables, null, 2)}</pre>,
                            },
                          ]}
                        />
                      ) : null}
                      <Flex justify="flex-end" style={{ marginTop: 12 }}>
                        <UiButton
                          danger
                          loading={stopping}
                          disabled={!item.runId}
                          onClick={() => {
                            if (!item.runId) {
                              return;
                            }
                            setCancelling((current) => [...current, item.runId!]);
                            runtime.cancelRun(item.runId);
                            message.info(
                              t('ui.runtime.runsView.stopping', { taskName: item.taskName }),
                            );
                            window.setTimeout(
                              () =>
                                setCancelling((current) =>
                                  current.filter((id) => id !== item.runId),
                                ),
                              8000,
                            );
                          }}
                        >
                          {t('ui.runtime.runsView.stopRunning')}
                        </UiButton>
                      </Flex>
                    </div>
                  );
                })}
              </Space>
            ) : runtime.queue.length === 0 ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('ui.runtime.runsView.noTasksAreCurrentlyRunningAndTheQueue')}
              />
            ) : null}
            {runtime.queue.length > 0 ? (
              <List
                size="small"
                dataSource={runtime.queue}
                renderItem={(item, index) => (
                  <List.Item>
                    <List.Item.Meta
                      avatar={<Tag color="blue">{index + 1}</Tag>}
                      title={item.taskName}
                      description={t('ui.runtime.runsView.waiting2', {
                        value:
                          item.trigger === 'schedule'
                            ? t('ui.runtime.runsView.bySchedule')
                            : item.trigger === 'hotkey'
                              ? t('ui.runtime.runsView.globalHotkeys')
                              : item.trigger === 'file'
                                ? t('ui.runtime.runsView.fileChanges')
                                : item.trigger === 'webhook'
                                  ? 'Webhook'
                                  : item.trigger === 'email'
                                    ? t('ui.runtime.runsView.newMail')
                                    : item.trigger === 'taskComplete'
                                      ? t('ui.runtime.runsView.missionAccomplished')
                                      : item.trigger === 'startup'
                                        ? t('ui.runtime.runsView.dingbantongshiStart')
                                        : item.trigger === 'recovery'
                                          ? t('ui.runtime.runsView.resumeOperation')
                                          : t('ui.runtime.runsView.manual'),
                      })}
                    />
                  </List.Item>
                )}
              />
            ) : null}
          </UiCard>
          <UiCard className="recent-runs-card">
            <Flex align="center" justify="space-between" gap={12} className="card-head">
              <Typography.Title level={2}>{t('ui.runtime.runsView.recentlyRun')}</Typography.Title>
              <UiButton
                type="button"
                className="secondary small"
                onClick={() => onNavigate('history')}
              >
                {t('ui.runtime.runsView.viewAll')}
              </UiButton>
            </Flex>
            {recentRuns.length === 0 ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('ui.runtime.runsView.thereAreNoRunningRecordsYetAfterPublishing')}
              />
            ) : (
              <List
                size="small"
                dataSource={recentRuns}
                renderItem={(run) => (
                  <List.Item
                    extra={
                      <Typography.Text type="secondary">
                        {formatTime(run.startedAt)}
                      </Typography.Text>
                    }
                  >
                    <Space>
                      <Tag
                        color={
                          run.status === 'success'
                            ? 'green'
                            : run.status === 'failed'
                              ? 'red'
                              : 'default'
                        }
                      >
                        {statusLabel(run.status)}
                      </Tag>
                      <Typography.Text strong>{run.taskName}</Typography.Text>
                    </Space>
                  </List.Item>
                )}
              />
            )}
          </UiCard>
        </div>
      ) : null}

      {tab === 'diagnostics' ? <RunDiagnosticsPanel runs={runtime.runs} /> : null}

      {tab === 'current' && paused ? (
        <UiCard className="recovery-card">
          <Flex align="flex-start" justify="space-between" gap={12}>
            <div>
              <Typography.Text type="secondary">
                {t('ui.runtime.runsView.needToBeProcessed')}
              </Typography.Text>
              <Typography.Title level={2}>
                「{paused.taskName}
                {t('ui.runtime.runsView.runFailed')}
              </Typography.Title>
              <Alert
                type="error"
                showIcon
                title={
                  paused.error?.businessMessage ?? t('ui.runtime.runsView.pleaseChooseWhatToDoNext')
                }
                description={
                  paused.error
                    ? `${paused.error.code}${
                        paused.error.businessCode ? ` · ${paused.error.businessCode}` : ''
                      }`
                    : undefined
                }
              />
            </div>
            <Tag color="red">{t('ui.runtime.runsView.queuePaused')}</Tag>
          </Flex>
          <Space wrap className="recovery-actions">
            <UiButton
              type="button"
              className="primary"
              onClick={() => {
                runtime.retry(paused.id);
                message.info(t('ui.runtime.runsView.retryingEntireTask'));
              }}
            >
              {t('ui.runtime.runsView.retryTheEntireTask')}
            </UiButton>
            {pausedResume ? (
              <UiButton
                type="button"
                className="secondary"
                onClick={() => {
                  runtime.resumeFromFailedStep(paused.id);
                  message.info(t('ui.runtime.runsView.submittedContinuationFromFailedStep'));
                }}
              >
                {t('ui.runtime.runsView.resumeFromAFailedStep')}
              </UiButton>
            ) : null}
            <UiButton
              type="button"
              className="secondary"
              onClick={() => {
                runtime.skipStep(paused.id);
                message.info(t('ui.runtime.runsView.theFailedStepHasBeenSkippedAndExecution'));
              }}
            >
              {t('ui.runtime.runsView.skipFailedSteps')}
            </UiButton>
            <UiButton
              type="button"
              className="secondary"
              onClick={() => {
                runtime.continueTask(paused.id);
                message.info(t('ui.runtime.runsView.continuingTask'));
              }}
            >
              {t('ui.runtime.runsView.iVeTakenCareOfItLetS')}
            </UiButton>
            <UiButton
              type="button"
              className="secondary"
              onClick={() => {
                runtime.stopTask(paused.id);
                message.warning(t('ui.runtime.runsView.taskStopped'));
              }}
            >
              {t('ui.runtime.runsView.stop')}
            </UiButton>
            <UiButton
              type="button"
              className="secondary"
              onClick={() => {
                runtime.submitDiagnostic(paused.id);
                message.info(t('ui.runtime.runsView.generatingDiagnosticPackage'));
              }}
            >
              {t('ui.runtime.runsView.submitDiagnostics')}
            </UiButton>
            {pausedScreenshot ? (
              <UiButton
                type="button"
                className="secondary"
                onClick={() => {
                  runtime.openScreenshot(pausedScreenshot);
                  message.info(t('ui.runtime.runsView.failedScreenshotHasBeenOpened'));
                }}
              >
                {t('ui.runtime.runsView.viewFailureScreenshots')}
              </UiButton>
            ) : null}
            <AiFailureHelp run={paused} />
          </Space>
          {paused.diagnosticPath ? (
            <Typography.Paragraph type="secondary">
              {t('ui.runtime.runsView.diagnosticPackage')}
              <Typography.Text code>{paused.diagnosticPath}</Typography.Text>
            </Typography.Paragraph>
          ) : null}
          <Typography.Paragraph type="secondary" className="hint">
            {t('ui.runtime.runsView.skipWillRerunTheTaskAndMarkThe')}
          </Typography.Paragraph>
        </UiCard>
      ) : null}

      {tab === 'history' ? (
        <UiCard className="run-history-panel">
          <Flex align="center" justify="space-between" gap={12} className="card-head">
            <Typography.Title level={2}>{t('ui.runtime.runsView.tabHistory')}</Typography.Title>
            <Typography.Text type="secondary">
              {runtime.runs.length} {t('ui.runtime.runsView.items')}
            </Typography.Text>
          </Flex>
          <Flex align="center" gap={8} className="task-toolbar">
            <UiInput
              className="text-input"
              type="search"
              placeholder={t('ui.runtime.runsView.searchTaskNames')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <Select
              value={status}
              onChange={(value) => setStatus(value as typeof status)}
              options={[
                { value: 'all', label: t('ui.runtime.runsView.allResults') },
                { value: 'success', label: t('ui.runtime.runsView.complete') },
                { value: 'failed', label: t('ui.runtime.runsView.failed') },
                { value: 'cancelled', label: t('ui.runtime.runsView.stopped') },
              ]}
            />
          </Flex>
          {runtime.runs.length === 0 ? (
            <UiCard className="empty-state">
              <Empty
                description={t('ui.runtime.runsView.thereAreNoRunningRecordsYetAfterPublishing')}
              />
            </UiCard>
          ) : visibleRuns.length === 0 ? (
            <UiCard className="empty-state">
              <Empty
                description={t('ui.runtime.runsView.thereAreNoMatchingRunRecordsTryChanging')}
              />
            </UiCard>
          ) : (
            <Table<LocalRun>
              className="run-history-table"
              size="small"
              rowKey="id"
              dataSource={visibleRuns}
              scroll={{ x: 860 }}
              pagination={{
                pageSize: 10,
                showSizeChanger: true,
                pageSizeOptions: [10, 20, 50],
              }}
              expandable={{
                columnWidth: 44,
                expandedRowRender: (run) => (
                  <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
                    {run.error ? (
                      <Alert
                        type="error"
                        showIcon
                        title={run.error.businessMessage}
                        description={[
                          run.error.businessCode,
                          run.error.category
                            ? t(
                                run.error.category === 'business'
                                  ? 'ui.runtime.runsView.categoryBusiness'
                                  : run.error.category === 'human'
                                    ? 'ui.runtime.runsView.categoryHuman'
                                    : 'ui.runtime.runsView.categoryTechnical',
                              )
                            : '',
                          run.error.category
                            ? t(
                                run.error.retryable
                                  ? 'ui.runtime.runsView.retryable'
                                  : 'ui.runtime.runsView.notRetryable',
                              )
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      />
                    ) : null}
                    {run.compensation ? (
                      <Alert
                        type={run.compensation.status === 'success' ? 'success' : 'warning'}
                        showIcon
                        title={t(
                          run.compensation.status === 'success'
                            ? 'ui.runtime.runsView.compensationSucceeded'
                            : 'ui.runtime.runsView.compensationFailed',
                        )}
                        description={t(
                          run.compensation.status === 'success'
                            ? 'ui.runtime.runsView.compensationSucceededSummary'
                            : 'ui.runtime.runsView.compensationFailedSummary',
                          {
                            name:
                              runtime.tasks.find(
                                (task) => task.workflow.workflowId === run.compensation?.workflowId,
                              )?.name ?? run.compensation.workflowId,
                            count: run.compensation.steps.length,
                            message: run.compensation.error?.businessMessage ?? '',
                          },
                        )}
                      />
                    ) : null}
                    {run.status === 'failed' ? (
                      <AiFailureHelp run={run} className="ai-failure-help" />
                    ) : null}
                    <RunStepList
                      steps={run.steps}
                      runId={run.id}
                      summaryId={run.id}
                      taskId={run.taskId}
                      openScreenshot={runtime.openScreenshot}
                      loadScreenshot={runtime.loadScreenshot}
                    />
                    {run.variables && Object.keys(run.variables).length > 0 ? (
                      <Collapse
                        size="small"
                        className="data-preview"
                        items={[
                          {
                            key: 'variables',
                            label: t('ui.runtime.runsView.dataPreviewVariables', {
                              length: Object.keys(run.variables).length,
                            }),
                            children: <pre>{JSON.stringify(run.variables, null, 2)}</pre>,
                          },
                        ]}
                      />
                    ) : null}
                    {stepResumePlan(run) ? (
                      <UiButton
                        type="button"
                        className="secondary small"
                        onClick={() => {
                          runtime.resumeFromFailedStep(run.id);
                          message.info(
                            t('ui.runtime.runsView.submittedContinuationFromFailedStep'),
                          );
                        }}
                      >
                        {t('ui.runtime.runsView.resumeFromAFailedStep')}
                      </UiButton>
                    ) : null}
                    {run.workflowSnapshot ? (
                      <UiButton
                        type="button"
                        className="secondary small"
                        onClick={() => {
                          runtime.replaySnapshot(run.id);
                          message.info(t('ui.runtime.runsView.aRerunHasBeenSubmittedBasedOnThe'));
                        }}
                      >
                        {t('ui.runtime.runsView.reRunBasedOnTheVersionAtThat')}
                      </UiButton>
                    ) : null}
                    {run.recovery ? (
                      <Typography.Text type="secondary">
                        {t('ui.runtime.runsView.processed')}
                        {recoveryLabel(run.recovery)}
                      </Typography.Text>
                    ) : null}
                  </Space>
                ),
              }}
              columns={[
                {
                  title: t('ui.runtime.runsView.status'),
                  dataIndex: 'status',
                  width: 96,
                  render: (value: LocalRun['status']) => (
                    <Tag
                      color={value === 'success' ? 'green' : value === 'failed' ? 'red' : 'default'}
                    >
                      {statusLabel(value)}
                    </Tag>
                  ),
                },
                {
                  title: t('ui.runtime.runsView.task'),
                  dataIndex: 'taskName',
                  render: (value: string, run) =>
                    run.mobileDevice || run.releaseEnvironment ? (
                      <Flex vertical gap={2}>
                        <Typography.Text strong>{value}</Typography.Text>
                        <Space size={4} wrap>
                          {run.mobileDevice ? <Tag color="cyan">{run.mobileDevice}</Tag> : null}
                          {run.releaseEnvironment ? (
                            <Tag color={run.releaseCanary ? 'gold' : 'geekblue'}>
                              {run.releaseEnvironment}
                              {run.releaseVersion ? ` · v${run.releaseVersion}` : ''}
                              {run.releaseCanary ? ' · canary' : ''}
                            </Tag>
                          ) : null}
                        </Space>
                      </Flex>
                    ) : (
                      <Typography.Text strong>{value}</Typography.Text>
                    ),
                },
                {
                  title: t('ui.runtime.runsView.startedAt'),
                  dataIndex: 'startedAt',
                  width: 150,
                  render: (value: string) => (
                    <Typography.Text type="secondary">{formatTime(value)}</Typography.Text>
                  ),
                },
                {
                  title: t('ui.runtime.runsView.duration'),
                  key: 'duration',
                  width: 100,
                  render: (_, run) => (
                    <Typography.Text type="secondary">
                      {(run.durationMs / 1000).toFixed(1)} {t('ui.runtime.runsView.seconds')}
                    </Typography.Text>
                  ),
                },
                {
                  title: t('ui.runtime.runsView.summary'),
                  dataIndex: 'summaryStatus',
                  width: 120,
                  render: (value: LocalRun['summaryStatus']) => (
                    <Tag color={value === 'pending' ? 'orange' : 'green'}>
                      {value === 'pending'
                        ? t('ui.runtime.runsView.abstractToBeSubmitted')
                        : t('ui.runtime.runsView.summarySynced')}
                    </Tag>
                  ),
                },
              ]}
            />
          )}
        </UiCard>
      ) : null}
    </div>
  );
}

interface RunStepListProps {
  steps: ExecutionStep[];
  runId: string;
  summaryId: string;
  taskId: string;
  openScreenshot: (path: string) => void;
  loadScreenshot: (path: string) => Promise<string>;
}

function RunStepList({
  steps,
  runId,
  summaryId,
  taskId,
  openScreenshot,
  loadScreenshot,
}: RunStepListProps) {
  return (
    <List
      size="small"
      className="run-steps"
      dataSource={steps}
      renderItem={(step, index) => (
        <List.Item>
          <List.Item.Meta
            avatar={<Tag color="blue">{index + 1}</Tag>}
            title={step.title ?? step.nodeType}
            description={
              <Space orientation="vertical" size={6} style={{ width: '100%' }}>
                <Typography.Text
                  type={
                    step.status === 'success'
                      ? 'success'
                      : step.status === 'failed'
                        ? 'danger'
                        : 'secondary'
                  }
                >
                  {statusLabel(step.status)} · {step.durationMs} ms
                </Typography.Text>
                {step.error ? (
                  <Typography.Text type="danger">
                    {step.error.businessMessage}
                    {step.error.businessCode ? ` · ${step.error.businessCode}` : ''}
                  </Typography.Text>
                ) : null}
                {step.screenshot ? (
                  <FailureScreenshot
                    summaryId={summaryId}
                    taskId={taskId}
                    stepId={step.nodeId}
                    path={step.screenshot}
                    openScreenshot={openScreenshot}
                    loadScreenshot={loadScreenshot}
                  />
                ) : null}
                {step.subSteps?.length ? (
                  <RunStepList
                    steps={step.subSteps}
                    runId={`${runId}-${step.nodeId}`}
                    summaryId={summaryId}
                    taskId={taskId}
                    openScreenshot={openScreenshot}
                    loadScreenshot={loadScreenshot}
                  />
                ) : null}
              </Space>
            }
          />
        </List.Item>
      )}
    />
  );
}

function baselineKey(taskId: string, stepId: string): string {
  return `dingbantongshi.screenshot-baseline:${taskId}:${stepId}`;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new window.Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(t('ui.runtime.runsView.unableToLoadScreenshot')));
    image.src = src;
  });
}

async function compareImageUrls(current: string, baseline: string): Promise<number> {
  const [currentImage, baselineImage] = await Promise.all([
    loadImage(current),
    loadImage(baseline),
  ]);
  const width = Math.max(1, Math.min(640, baselineImage.naturalWidth || 640));
  const height = Math.max(
    1,
    Math.round(
      (baselineImage.naturalHeight || 480) * (width / (baselineImage.naturalWidth || width)),
    ),
  );
  const baselineCanvas = document.createElement('canvas');
  baselineCanvas.width = width;
  baselineCanvas.height = height;
  const currentCanvas = document.createElement('canvas');
  currentCanvas.width = width;
  currentCanvas.height = height;
  const baselineContext = baselineCanvas.getContext('2d');
  const currentContext = currentCanvas.getContext('2d');
  if (!baselineContext || !currentContext) {
    throw new Error(t('ui.runtime.runsView.theBrowserDoesNotSupportScreenshotComparison'));
  }
  baselineContext.drawImage(baselineImage, 0, 0, width, height);
  currentContext.drawImage(currentImage, 0, 0, width, height);
  const baselinePixels = baselineContext.getImageData(0, 0, width, height).data;
  const currentPixels = currentContext.getImageData(0, 0, width, height).data;
  let changed = 0;
  for (let index = 0; index < baselinePixels.length; index += 4) {
    if (
      Math.abs(baselinePixels[index]! - currentPixels[index]!) > 24 ||
      Math.abs(baselinePixels[index + 1]! - currentPixels[index + 1]!) > 24 ||
      Math.abs(baselinePixels[index + 2]! - currentPixels[index + 2]!) > 24
    ) {
      changed += 1;
    }
  }
  return (changed / (width * height)) * 100;
}

interface FailureScreenshotProps {
  summaryId: string;
  taskId: string;
  stepId: string;
  path: string;
  openScreenshot: (path: string) => void;
  loadScreenshot: (path: string) => Promise<string>;
}

function FailureScreenshot({
  summaryId,
  taskId,
  stepId,
  path,
  openScreenshot,
  loadScreenshot,
}: FailureScreenshotProps) {
  const key = baselineKey(taskId, stepId);
  const [currentUrl, setCurrentUrl] = useState('');
  const [baselinePath, setBaselinePath] = useState('');
  const [baselineUrl, setBaselineUrl] = useState('');
  const [diff, setDiff] = useState<{ percent: number; current: string; baseline: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [error, setError] = useState('');
  const { message } = AntdApp.useApp();

  useEffect(() => {
    let active = true;
    let stored = '';
    try {
      stored = localStorage.getItem(key) ?? '';
    } catch {
      // Keep the empty default when storage is unavailable.
    }
    setBaselinePath(stored);
    void loadScreenshot(path)
      .then((url) => active && setCurrentUrl(url))
      .catch((cause) => active && setError(String(cause)));
    if (stored) {
      void loadScreenshot(stored)
        .then((url) => active && setBaselineUrl(url))
        .catch(() => active && setBaselinePath(''));
    }
    return () => {
      active = false;
    };
  }, [key, loadScreenshot, path]);

  async function handleUpload(): Promise<void> {
    const session = loadCloudSession();
    if (!session) {
      message.error(t('ui.runtime.runsView.cloudNotConnected'));
      return;
    }
    setUploadBusy(true);
    try {
      const url = currentUrl || (await loadScreenshot(path));
      const match = /^data:([^;]+);base64,(.+)$/.exec(url);
      if (!match?.[1] || !match[2]) {
        throw new Error(t('ui.runtime.runsView.unableToReadScreenshot'));
      }
      if (match[2].length > 6_990_000) {
        throw new Error(t('ui.runtime.runsView.screenshotTooLargeForCloud'));
      }
      const filename = path.split('\\').pop()?.split('/').pop() || 'failure.png';
      const artifact = await uploadRunArtifact(session, {
        summaryId,
        kind: 'screenshot',
        filename,
        contentType: match[1],
        dataBase64: match[2],
      });
      message.success(
        t('ui.runtime.runsView.screenshotUploadedToCloud', { filename: artifact.filename }),
      );
    } catch (cause) {
      message.error(t('ui.runtime.runsView.uploadScreenshotFailed', { value: String(cause) }));
    } finally {
      setUploadBusy(false);
    }
  }

  async function handleEvidenceUpload(): Promise<void> {
    const session = loadCloudSession();
    if (!session) {
      message.error(t('ui.runtime.runsView.cloudNotConnected'));
      return;
    }
    const path = await invoke<string | null>('pick_file', {
      title: t('ui.runtime.runsView.pickEvidenceTitle'),
    });
    if (!path) return;
    setEvidenceBusy(true);
    try {
      const dataBase64 = await invoke<string>('read_file_base64', {
        path,
        maxBytes: 6 * 1024 * 1024,
      });
      const filename = path.split('\\').pop()?.split('/').pop() || 'evidence.bin';
      const extension = filename.split('.').pop()?.toLowerCase() ?? '';
      const contentType =
        extension === 'har' || extension === 'json'
          ? 'application/json'
          : extension === 'zip'
            ? 'application/zip'
            : extension === 'png'
              ? 'image/png'
              : extension === 'jpg' || extension === 'jpeg'
                ? 'image/jpeg'
                : 'application/octet-stream';
      const kind =
        extension === 'png' || extension === 'jpg' || extension === 'jpeg'
          ? 'screenshot'
          : 'diagnostic';
      const artifact = await uploadRunArtifact(session, {
        summaryId,
        kind,
        filename,
        contentType,
        dataBase64,
      });
      message.success(t('ui.runtime.runsView.evidenceUploaded', { filename: artifact.filename }));
    } catch (cause) {
      message.error(t('ui.runtime.runsView.evidenceUploadFailed', { value: String(cause) }));
    } finally {
      setEvidenceBusy(false);
    }
  }

  async function handleCompare(): Promise<void> {
    if (!currentUrl || !baselineUrl) {
      return;
    }
    setBusy(true);
    try {
      const percent = await compareImageUrls(currentUrl, baselineUrl);
      setDiff({ percent, current: currentUrl, baseline: baselineUrl });
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="failure-screenshot">
      {currentUrl ? (
        <Image
          className="failure-thumb"
          width={132}
          src={currentUrl}
          alt={t('ui.runtime.runsView.failureScreenshotThumbnail')}
        />
      ) : null}
      <Space wrap>
        <UiButton type="button" className="secondary small" onClick={() => openScreenshot(path)}>
          {t('ui.runtime.runsView.viewFailureScreenshots')}
        </UiButton>
        <UiButton
          type="button"
          className="secondary small"
          onClick={() => {
            setBaselinePath(path);
            setBaselineUrl(currentUrl);
            try {
              localStorage.setItem(key, path);
            } catch {
              // Baseline persistence is best-effort.
            }
          }}
        >
          {t('ui.runtime.runsView.setAsBaseline')}
        </UiButton>
        <UiButton
          type="button"
          className="secondary small"
          loading={uploadBusy}
          onClick={() => void handleUpload()}
        >
          {t('ui.runtime.runsView.uploadScreenshotToCloud')}
        </UiButton>
        <UiButton
          type="button"
          className="secondary small"
          loading={evidenceBusy}
          onClick={() => void handleEvidenceUpload()}
        >
          {t('ui.runtime.runsView.uploadEvidence')}
        </UiButton>
        {baselinePath ? (
          <UiButton
            type="button"
            className="secondary small"
            disabled={busy || !baselineUrl || !currentUrl}
            onClick={() => void handleCompare()}
          >
            {busy ? t('ui.runtime.runsView.comparing') : t('ui.runtime.runsView.compareBaseline')}
          </UiButton>
        ) : null}
      </Space>
      <Typography.Text code>{path}</Typography.Text>
      {error ? <Typography.Text type="danger">{error}</Typography.Text> : null}
      <Modal
        open={Boolean(diff)}
        width={1000}
        title={
          diff
            ? t('ui.runtime.runsView.screenshotDifference', { value: diff.percent.toFixed(1) })
            : t('ui.runtime.runsView.screenshotComparison')
        }
        footer={null}
        onCancel={() => setDiff(null)}
        className="screenshot-compare-dialog"
        destroyOnHidden
      >
        {diff ? (
          <div className="screenshot-compare-grid">
            <Flex vertical align="center" gap={6}>
              <Image
                width="100%"
                src={diff.baseline}
                alt={t('ui.runtime.runsView.baselineScreenshot')}
              />
              <Typography.Text type="secondary">
                {t('ui.runtime.runsView.baseline')}
              </Typography.Text>
            </Flex>
            <Flex vertical align="center" gap={6}>
              <Image
                width="100%"
                src={diff.current}
                alt={t('ui.runtime.runsView.screenshotOfThisFailure')}
              />
              <Typography.Text type="secondary">
                {t('ui.runtime.runsView.thisFailure')}
              </Typography.Text>
            </Flex>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

function recoveryLabel(recovery: string): string {
  if (recovery === 'retried') return t('ui.runtime.runsView.tryAgain');
  if (recovery === 'continued') return t('ui.runtime.runsView.continue');
  if (recovery === 'skipped') return t('ui.runtime.runsView.skipFailedSteps');
  if (recovery === 'stopped') return t('ui.runtime.runsView.stop');
  if (recovery === 'resumed') return t('ui.runtime.runsView.resumeFromAFailedStep');
  return recovery;
}
