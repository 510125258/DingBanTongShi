import { Alert, Button, Collapse, Drawer, Flex, List, Spin, Tag, Typography } from 'antd';
import { t } from '../i18n';

export interface TrialStep {
  nodeId: string;
  nodeType: string;
  title?: string;
  status: 'success' | 'failed' | 'skipped';
  attempts: number;
  durationMs: number;
  error?: {
    code: string;
    businessMessage: string;
    message: string;
    businessCode?: string;
  };
  screenshot?: string;
  subSteps?: TrialStep[];
}

export interface TrialResult {
  status: 'success' | 'failed';
  durationMs: number;
  steps: TrialStep[];
  error?: {
    code: string;
    businessMessage: string;
    message: string;
    businessCode?: string;
  };
  runId?: number;
  variables?: Record<string, unknown>;
}

interface RunPanelProps {
  running: boolean;
  result: TrialResult | null;
  error: string | null;
  liveVariables?: Record<string, unknown> | null;
  onClose: () => void;
  onStop?: () => void;
}

function statusLabel(status: TrialStep['status']): string {
  if (status === 'success') return t('ui.designer.runPanel.complete');
  if (status === 'skipped') return t('ui.designer.runPanel.skipped');
  return t('ui.designer.runPanel.failed');
}

function TrialStepList({ steps }: { steps: TrialStep[] }) {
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
              <>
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
                  {step.attempts > 1
                    ? t('ui.designer.runPanel.attempts', { attempts: step.attempts })
                    : ''}
                </Typography.Text>
                {step.error ? (
                  <Typography.Paragraph type="danger" style={{ margin: '4px 0 0' }}>
                    {step.error.businessMessage}
                    {step.error.businessCode ? ` · ${step.error.businessCode}` : ''}
                  </Typography.Paragraph>
                ) : null}
                {step.screenshot ? <Typography.Text code>{step.screenshot}</Typography.Text> : null}
                {step.subSteps?.length ? <TrialStepList steps={step.subSteps} /> : null}
              </>
            }
          />
        </List.Item>
      )}
    />
  );
}

export function RunPanel({
  running,
  result,
  error,
  liveVariables,
  onClose,
  onStop,
}: RunPanelProps) {
  if (!running && !result && !error) {
    return null;
  }

  const title = running
    ? t('ui.designer.runPanel.followingSteps')
    : result?.status === 'success'
      ? t('ui.designer.runPanel.testRunCompleted')
      : t('ui.designer.runPanel.testRunEncounteredAnIssue');

  return (
    <Drawer
      open
      size={460}
      title={t('ui.designer.runPanel.testRun', { title: title })}
      onClose={onClose}
      className="run-drawer"
      destroyOnHidden
    >
      {running ? (
        <>
          <Alert
            type="info"
            showIcon
            icon={<Spin size="small" />}
            title={t('ui.designer.runPanel.followingSteps2')}
            description={t('ui.designer.runPanel.openingBrowserOrDesktopSoftwarePleaseWaitDo')}
          />
          {onStop ? (
            <Flex justify="flex-end" style={{ marginTop: 12 }}>
              <Button danger onClick={onStop}>
                {t('ui.designer.runPanel.stopThisTestRun')}
              </Button>
            </Flex>
          ) : null}
        </>
      ) : null}

      {error ? <Alert type="error" showIcon title={error} /> : null}

      {liveVariables && Object.keys(liveVariables).length > 0 ? (
        <Collapse
          size="small"
          className="data-preview"
          style={{ marginTop: 12 }}
          items={[
            {
              key: 'live-variables',
              label: t('ui.designer.runPanel.liveVariablesMasked', {
                length: Object.keys(liveVariables).length,
              }),
              children: <pre>{JSON.stringify(liveVariables, null, 2)}</pre>,
            },
          ]}
        />
      ) : null}

      {result ? (
        <>
          <Flex justify="space-between" gap={12} className="run-summary">
            <Typography.Text>
              {t('ui.designer.runPanel.total')} {result.steps.length}{' '}
              {t('ui.designer.runPanel.step')} {(result.durationMs / 1000).toFixed(1)}{' '}
              {t('ui.designer.runPanel.seconds')}
            </Typography.Text>
            {result.runId ? (
              <Typography.Text type="secondary">
                {t('ui.designer.runPanel.runningRecord')}
                {result.runId}
              </Typography.Text>
            ) : null}
          </Flex>
          {result.error ? (
            <Alert
              type="error"
              showIcon
              title={result.error.businessMessage}
              description={`${result.error.code}${
                result.error.businessCode ? ` · ${result.error.businessCode}` : ''
              }`}
            />
          ) : null}
          {result.variables && Object.keys(result.variables).length > 0 ? (
            <Collapse
              size="small"
              className="data-preview"
              items={[
                {
                  key: 'variables',
                  label: t('ui.designer.runPanel.dataPreviewVariables', {
                    length: Object.keys(result.variables).length,
                  }),
                  children: <pre>{JSON.stringify(result.variables, null, 2)}</pre>,
                },
              ]}
            />
          ) : null}
          <TrialStepList steps={result.steps} />
        </>
      ) : null}
    </Drawer>
  );
}
