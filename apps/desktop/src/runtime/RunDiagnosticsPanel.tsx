import { useMemo } from 'react';
import { Empty, Flex, List, Space, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';

import { UiButton, UiCard } from '../ui/antd';
import { t } from '../i18n';
import type { LocalRun } from './model';
import { useRuntime } from './RuntimeContext';
import { analyzeRuns, type FailureCategory, type TaskDiagnostic } from './runDiagnostics';

const CATEGORY_KEY = {
  selector: 'ui.runtime.runDiagnostics.categorySelector',
  page: 'ui.runtime.runDiagnostics.categoryPage',
  network: 'ui.runtime.runDiagnostics.categoryNetwork',
  auth: 'ui.runtime.runDiagnostics.categoryAuth',
  permission: 'ui.runtime.runDiagnostics.categoryPermission',
  timeout: 'ui.runtime.runDiagnostics.categoryTimeout',
  data: 'ui.runtime.runDiagnostics.categoryData',
  unknown: 'ui.runtime.runDiagnostics.categoryUnknown',
} as const;

const CATEGORY_COLOR: Record<FailureCategory, string> = {
  selector: 'orange',
  page: 'gold',
  network: 'blue',
  auth: 'purple',
  permission: 'red',
  timeout: 'volcano',
  data: 'cyan',
  unknown: 'default',
};

const RECOMMENDATION_KEY = {
  selector: 'ui.runtime.runDiagnostics.recommendSelector',
  page: 'ui.runtime.runDiagnostics.recommendPage',
  network: 'ui.runtime.runDiagnostics.recommendNetwork',
  auth: 'ui.runtime.runDiagnostics.recommendAuth',
  permission: 'ui.runtime.runDiagnostics.recommendPermission',
  timeout: 'ui.runtime.runDiagnostics.recommendTimeout',
  data: 'ui.runtime.runDiagnostics.recommendData',
  unknown: 'ui.runtime.runDiagnostics.recommendUnknown',
} as const;

function categoryTag(category: FailureCategory | null) {
  if (!category) return <Tag>—</Tag>;
  return <Tag color={CATEGORY_COLOR[category]}>{t(CATEGORY_KEY[category])}</Tag>;
}

export function RunDiagnosticsPanel({ runs }: { runs: LocalRun[] }) {
  const runtime = useRuntime();
  const diagnostics = useMemo(() => analyzeRuns(runs), [runs]);

  const columns: ColumnsType<TaskDiagnostic> = [
    {
      title: t('ui.runtime.runDiagnostics.task'),
      dataIndex: 'taskName',
      key: 'task',
      render: (_, record) => (
        <Flex vertical gap={2}>
          <Space size={6} wrap>
            <Typography.Text strong>{record.taskName}</Typography.Text>
            {record.flaky ? <Tag color="orange">{t('ui.runtime.runDiagnostics.flaky')}</Tag> : null}
          </Space>
          <Typography.Text type="secondary">{record.taskId}</Typography.Text>
        </Flex>
      ),
    },
    {
      title: t('ui.runtime.runDiagnostics.runs'),
      key: 'runs',
      width: 120,
      render: (_, record) => (
        <Flex vertical gap={2}>
          <Typography.Text>
            {record.success}/{record.total}
          </Typography.Text>
          <Typography.Text type="secondary">
            {(record.successRate * 100).toFixed(1)}%
          </Typography.Text>
        </Flex>
      ),
    },
    {
      title: t('ui.runtime.runDiagnostics.consecutiveFailures'),
      dataIndex: 'consecutiveFailures',
      key: 'consecutive',
      width: 110,
      render: (value: number) =>
        value > 0 ? <Tag color="red">{value}</Tag> : <Typography.Text>0</Typography.Text>,
    },
    {
      title: t('ui.runtime.runDiagnostics.topCategory'),
      key: 'category',
      width: 130,
      render: (_, record) => categoryTag(record.topCategory),
    },
    {
      title: t('ui.runtime.runDiagnostics.failedSteps'),
      key: 'steps',
      render: (_, record) =>
        record.failedSteps.length === 0 ? (
          <Typography.Text type="secondary">—</Typography.Text>
        ) : (
          <Flex vertical gap={2}>
            {record.failedSteps.slice(0, 2).map((step) => (
              <Tooltip key={step.nodeId} title={step.lastMessage || step.nodeType}>
                <Typography.Text>
                  {step.title} × {step.count}
                </Typography.Text>
              </Tooltip>
            ))}
          </Flex>
        ),
    },
    {
      title: t('ui.runtime.runDiagnostics.recommendation'),
      key: 'recommendation',
      render: (_, record) =>
        record.topCategory ? (
          <Typography.Text type="secondary">
            {t(RECOMMENDATION_KEY[record.topCategory])}
          </Typography.Text>
        ) : (
          <Typography.Text type="secondary">
            {t('ui.runtime.runDiagnostics.recommendHealthy')}
          </Typography.Text>
        ),
    },
  ];

  return (
    <Space
      orientation="vertical"
      size="middle"
      className="run-diagnostics"
      style={{ width: '100%' }}
    >
      <UiCard>
        <Flex align="flex-start" justify="space-between" gap={12} className="card-head">
          <div>
            <Typography.Title level={2}>{t('ui.runtime.runDiagnostics.title')}</Typography.Title>
            <Typography.Paragraph type="secondary" style={{ margin: 0 }}>
              {t('ui.runtime.runDiagnostics.subtitle')}
            </Typography.Paragraph>
          </div>
        </Flex>

        {runs.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t('ui.runtime.runDiagnostics.noRuns')}
          />
        ) : (
          <>
            <div className="diagnostic-stats">
              <div className="diagnostic-stat">
                <span>{t('ui.runtime.runDiagnostics.flakyTasks')}</span>
                <strong>{diagnostics.flakyTaskCount}</strong>
              </div>
              <div className="diagnostic-stat">
                <span>{t('ui.runtime.runDiagnostics.failureRate')}</span>
                <strong>{(diagnostics.failureRate * 100).toFixed(1)}%</strong>
              </div>
              <div className="diagnostic-stat">
                <span>{t('ui.runtime.runDiagnostics.unstableSteps')}</span>
                <strong>{diagnostics.unstableStepCount}</strong>
              </div>
              <div className="diagnostic-stat">
                <span>{t('ui.runtime.runDiagnostics.topCategory')}</span>
                <strong>{t(CATEGORY_KEY[diagnostics.topCategory ?? 'unknown'])}</strong>
              </div>
            </div>

            <Typography.Title level={3} className="panel-block-title">
              {t('ui.runtime.runDiagnostics.taskDiagnosticsTitle')}
            </Typography.Title>
            <Table
              size="small"
              rowKey="taskId"
              columns={columns}
              dataSource={diagnostics.tasks}
              pagination={false}
              locale={{ emptyText: t('ui.runtime.runDiagnostics.noFailures') }}
            />
          </>
        )}
      </UiCard>

      <UiCard>
        <Flex align="flex-start" justify="space-between" gap={12} wrap>
          <div>
            <Typography.Title level={2}>
              {t('ui.runtime.runDiagnostics.recentFailures')}
            </Typography.Title>
            <Typography.Paragraph type="secondary">
              {t('ui.runtime.runDiagnostics.recentFailuresHint')}
            </Typography.Paragraph>
          </div>
          <Tag color={diagnostics.recentFailures.length ? 'red' : 'default'}>
            {diagnostics.recentFailures.length}
          </Tag>
        </Flex>
        {diagnostics.recentFailures.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t('ui.runtime.runDiagnostics.noFailures')}
          />
        ) : (
          <List
            size="small"
            className="diagnostic-failure-list"
            dataSource={diagnostics.recentFailures}
            renderItem={(failure) => (
              <List.Item>
                <Flex vertical gap={4} style={{ width: '100%' }}>
                  <Flex align="center" gap={8} wrap>
                    <Tag color="red">{t('ui.runtime.runsView.failed')}</Tag>
                    <Typography.Text strong>{failure.taskName}</Typography.Text>
                    {categoryTag(failure.category)}
                    <Typography.Text type="secondary">
                      {new Date(failure.startedAt).toLocaleString()}
                    </Typography.Text>
                    {failure.screenshot ? (
                      <UiButton
                        type="button"
                        className="secondary small"
                        onClick={() => runtime.openScreenshot(failure.screenshot!)}
                      >
                        {t('ui.runtime.runDiagnostics.viewScreenshot')}
                      </UiButton>
                    ) : null}
                  </Flex>
                  <Typography.Text type="secondary">
                    {failure.code ? `${failure.code} · ` : ''}
                    {failure.message || '—'}
                  </Typography.Text>
                  {failure.diagnosticPath ? (
                    <Typography.Text type="secondary">
                      {t('ui.runtime.runDiagnostics.diagnosticPackage')}{' '}
                      <Typography.Text code>{failure.diagnosticPath}</Typography.Text>
                    </Typography.Text>
                  ) : null}
                </Flex>
              </List.Item>
            )}
          />
        )}
      </UiCard>
    </Space>
  );
}
