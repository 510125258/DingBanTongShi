import { Alert, Badge, Flex, Form, List, Space, Steps, Tag, Typography } from 'antd';
import {
  DesktopOutlined,
  EditOutlined,
  GlobalOutlined,
  MobileOutlined,
  SafetyCertificateOutlined,
  StopOutlined,
} from '@ant-design/icons';
import { UiButton, UiCard, UiInput } from '../ui/antd';
import { PageHeader } from '../ui/PageHeader';
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { Workflow } from '@dingbantongshi/workflow-schema';
import { t } from '../i18n';
import { MobileDeviceSelect } from './MobileDeviceSelect';
import {
  buildMobileRecordedWorkflow,
  describeMobileStep,
  type MobileRecordedStep,
} from './mobileRecording';

interface RecordViewProps {
  onImport: (workflow: Workflow) => void;
  onBack: () => void;
}

type RecordMode = 'browser' | 'desktop' | 'mobile';

interface RecordingResult {
  workflow: Workflow;
  events: unknown[];
  hints?: unknown[];
}

interface MobileRecordStatus {
  running: boolean;
  steps?: MobileRecordedStep[];
  error?: string;
}

function parseResult(raw: string): RecordingResult {
  const parsed = JSON.parse(raw) as Partial<RecordingResult>;
  if (!parsed.workflow || !Array.isArray(parsed.workflow.nodes)) {
    throw new Error(t('ui.designer.recordView.theRecordingResultIsIncompletePleaseRecordAgain'));
  }
  return {
    workflow: parsed.workflow,
    events: Array.isArray(parsed.events) ? parsed.events : [],
    hints: Array.isArray(parsed.hints) ? parsed.hints : [],
  };
}

export function RecordView({ onImport, onBack }: RecordViewProps) {
  const [mode, setMode] = useState<RecordMode>('browser');
  const [url, setUrl] = useState('https://');
  const [device, setDevice] = useState('');
  const [mobileSteps, setMobileSteps] = useState<MobileRecordedStep[]>([]);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState<RecordingResult | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!recording) {
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    if (!recording || mode !== 'mobile') {
      return;
    }
    const timer = window.setInterval(() => {
      void invoke<MobileRecordStatus>('mobile_record_status')
        .then((status) => {
          if (Array.isArray(status.steps)) {
            setMobileSteps(status.steps);
          }
          if (status.error) {
            setError(status.error);
          }
        })
        .catch((cause: unknown) => setError(String(cause)));
    }, 500);
    return () => window.clearInterval(timer);
  }, [mode, recording]);

  async function start(): Promise<void> {
    if (mode === 'browser' && !/^https?:\/\//i.test(url.trim())) {
      setError(t('ui.designer.recordView.pleaseEnterAUrlStartingWithHttpOr'));
      return;
    }
    setBusy(true);
    setError('');
    setResult(null);
    try {
      setMobileSteps([]);
      if (mode === 'browser') {
        await invoke('start_browser_recording', { url: url.trim() });
      } else if (mode === 'mobile') {
        await invoke('mobile_record_start', { device: device || null });
      } else {
        await invoke('start_desktop_recording');
      }
      setElapsed(0);
      setRecording(true);
    } catch (cause) {
      setError(t('ui.designer.recordView.unableToStartRecording', { value: String(cause) }));
    } finally {
      setBusy(false);
    }
  }

  async function stop(): Promise<void> {
    setBusy(true);
    setError('');
    try {
      let next: RecordingResult;
      if (mode === 'mobile') {
        const status = await invoke<MobileRecordStatus>('mobile_record_stop');
        if (status.error) {
          throw new Error(status.error);
        }
        const steps = Array.isArray(status.steps) ? status.steps : [];
        setMobileSteps(steps);
        const built = buildMobileRecordedWorkflow(steps);
        next = { workflow: built.workflow, events: [], hints: built.hints };
      } else {
        const raw = await invoke<string>(
          mode === 'browser' ? 'stop_browser_recording' : 'stop_desktop_recording',
        );
        next = parseResult(raw);
      }
      setResult(next);
      setRecording(false);
      if (next.workflow.nodes.length === 0) {
        setError(
          mode === 'browser'
            ? t('ui.designer.recordView.noOperationsWereRecordedThisTimePleaseStart')
            : mode === 'desktop'
              ? t('ui.designer.recordView.noOperationsWereRecordedThisTimePleaseStart2')
              : t('ui.designer.recordView.noOperationsWereRecordedThisTimePleaseStart3'),
        );
      }
    } catch (cause) {
      setError(t('ui.designer.recordView.failedToStopRecording', { value: String(cause) }));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(): Promise<void> {
    setBusy(true);
    try {
      if (mode === 'mobile') {
        await invoke('mobile_record_stop');
      } else {
        await invoke(mode === 'browser' ? 'cancel_browser_recording' : 'cancel_desktop_recording');
      }
    } catch {
      // The recorder may already have exited.
    } finally {
      setRecording(false);
      setBusy(false);
    }
  }

  const copy =
    mode === 'browser'
      ? {
          subtitle: t('ui.designer.recordView.openASeparateBrowserWindowAndClickAnd'),
          heroTitle: t('ui.designer.recordView.firstEnterTheWebPageYouWantTo'),
          heroDescription: t('ui.designer.recordView.itIsRecommendedToUseTestAccountsOr'),
          start: t('ui.designer.recordView.startRecordingWebPage'),
          hint: t('ui.designer.recordView.recordingLaunchesAMicrosoftEdgeWindowPleaseClose'),
          liveInstruction: t('ui.designer.recordView.nowGoToTheBrowserWindowAndComplete'),
          liveAlertTitle: t('ui.designer.recordView.browserWindowIsOpen'),
        }
      : mode === 'desktop'
        ? {
            subtitle: t('ui.designer.recordView.switchToTheWindowsSoftwareYouWantTo'),
            heroTitle: t('ui.designer.recordView.recordClicksAndInputInWindowsSoftware'),
            heroDescription: t(
              'ui.designer.recordView.recordingWillRecordSoftwareButtonsWindowsInputBo',
            ),
            start: t('ui.designer.recordView.startRecordingDesktopOperations'),
            hint: t('ui.designer.recordView.desktopRecordingRequiresTheWindowsSessionToBe'),
            liveInstruction: t('ui.designer.recordView.nowSwitchToTheWindowsSoftwareYouWant'),
            liveAlertTitle: t('ui.designer.recordView.monitoringDesktopClicksInputAndShortcutKeys'),
          }
        : {
            subtitle: t('ui.designer.recordView.recordClicksAndGesturesOnTheAndroidDevice'),
            heroTitle: t('ui.designer.recordView.performOperationsOnTheAndroidDeviceAndThey'),
            heroDescription: t(
              'ui.designer.recordView.mobileRecordingCapturesTapsLongPressSwipesAnd',
            ),
            start: t('ui.designer.recordView.startRecordingMobileOperations'),
            hint: t('ui.designer.recordView.mobileRecordingRequiresUsbDebugging'),
            liveInstruction: t('ui.designer.recordView.nowOperateTheAndroidDeviceAndTapStop'),
            liveAlertTitle: t('ui.designer.recordView.monitoringAndroidTapsGestures'),
          };

  return (
    <div className="page">
      <PageHeader
        title={t('ui.designer.recordView.iDoItAgainDingBanTongShiRemembersTheSteps')}
        description={copy.subtitle}
        actions={
          <UiButton type="button" className="secondary" onClick={onBack}>
            {t('ui.designer.recordView.returnToTemplate')}
          </UiButton>
        }
      />

      {error ? <Alert type="error" showIcon title={error} /> : null}

      {!recording && !result ? (
        <>
          <UiCard className="record-card">
            <div className="record-mode-cards">
              {[
                {
                  value: 'browser' as RecordMode,
                  icon: <GlobalOutlined />,
                  title: t('ui.designer.recordView.webPageRecording'),
                  description: t('ui.designer.recordView.modeBrowserDesc'),
                },
                {
                  value: 'desktop' as RecordMode,
                  icon: <DesktopOutlined />,
                  title: t('ui.designer.recordView.desktopSoftwareRecording'),
                  description: t('ui.designer.recordView.modeDesktopDesc'),
                },
                {
                  value: 'mobile' as RecordMode,
                  icon: <MobileOutlined />,
                  title: t('ui.designer.mobileRecorder.button'),
                  description: t('ui.designer.recordView.modeMobileDesc'),
                },
              ].map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className={`record-mode-card${mode === item.value ? ' active' : ''}`}
                  disabled={busy}
                  onClick={() => {
                    setMode(item.value);
                    setError('');
                  }}
                >
                  <span className="record-mode-icon">{item.icon}</span>
                  <span className="record-mode-text">
                    <strong>{item.title}</strong>
                    <small>{item.description}</small>
                  </span>
                </button>
              ))}
            </div>
          </UiCard>

          <div className="record-layout">
            <UiCard className="record-card record-setup-card">
              <Typography.Title level={2}>{copy.heroTitle}</Typography.Title>
              <Typography.Paragraph type="secondary">{copy.heroDescription}</Typography.Paragraph>
              {mode === 'browser' ? (
                <Form layout="vertical" component={false} className="record-url">
                  <Form.Item label={t('ui.designer.recordView.startingUrl')}>
                    <UiInput
                      className="text-input"
                      value={url}
                      onChange={(event) => setUrl(event.target.value)}
                      placeholder="https://example.com"
                      disabled={busy}
                    />
                  </Form.Item>
                </Form>
              ) : mode === 'mobile' ? (
                <Form layout="vertical" component={false} className="record-url">
                  <Form.Item label={t('ui.designer.mobileRecorder.device')}>
                    <MobileDeviceSelect value={device} onChange={setDevice} disabled={busy} />
                  </Form.Item>
                </Form>
              ) : (
                <Alert
                  type="info"
                  showIcon
                  title={t('ui.designer.recordView.afterStartingFirstSwitchToTheSoftwareWindow')}
                  description={t(
                    'ui.designer.recordView.recordingWillCaptureMouseClicksInputBoxText',
                  )}
                />
              )}
              <div className="button-row">
                <UiButton
                  type="button"
                  className="primary"
                  onClick={() => void start()}
                  disabled={busy}
                >
                  {busy ? t('ui.designer.recordView.startingRecording') : copy.start}
                </UiButton>
                <UiButton type="button" className="secondary" onClick={onBack}>
                  {t('ui.designer.recordView.useTemplateFirst')}
                </UiButton>
              </div>
              <Typography.Paragraph type="secondary" className="hint">
                {copy.hint}
              </Typography.Paragraph>
            </UiCard>

            <UiCard className="record-card record-guide-card">
              <Typography.Title level={2}>
                {t('ui.designer.recordView.recordingSteps')}
              </Typography.Title>
              <Steps
                size="small"
                orientation="vertical"
                items={
                  mode === 'browser'
                    ? [
                        { title: t('ui.designer.recordView.clickTheButton') },
                        { title: t('ui.designer.recordView.fillInForm') },
                        { title: t('ui.designer.recordView.generateDraft') },
                      ]
                    : mode === 'desktop'
                      ? [
                          { title: t('ui.designer.recordView.openTheSoftware') },
                          { title: t('ui.designer.recordView.clickEnter') },
                          { title: t('ui.designer.recordView.generateDraft') },
                        ]
                      : [
                          { title: t('ui.designer.recordView.connectTheAndroidDevice') },
                          { title: t('ui.designer.recordView.tapSwipeOrLongPress') },
                          { title: t('ui.designer.recordView.generateDraft') },
                        ]
                }
              />
            </UiCard>
          </div>

          <div className="record-tips">
            <div className="record-tips-item">
              <SafetyCertificateOutlined />
              <span>{t('ui.designer.recordView.tipSafe')}</span>
            </div>
            <div className="record-tips-item">
              <StopOutlined />
              <span>{t('ui.designer.recordView.tipStop')}</span>
            </div>
            <div className="record-tips-item">
              <EditOutlined />
              <span>{t('ui.designer.recordView.tipEdit')}</span>
            </div>
          </div>
        </>
      ) : null}

      {recording ? (
        <UiCard className="record-card record-live">
          <Flex align="center" justify="space-between" gap={16} wrap>
            <Space>
              <Badge status="processing" text={t('ui.designer.recordView.recording')} />
              <Tag>
                {elapsed} {t('ui.designer.recordView.seconds')}
              </Tag>
              {mode === 'mobile' ? (
                <Tag color="blue">
                  {t('ui.designer.recordView.steps')} {mobileSteps.length}
                </Tag>
              ) : null}
            </Space>
            <Space>
              <UiButton
                type="button"
                className="secondary"
                onClick={() => void cancel()}
                disabled={busy}
              >
                {t('ui.designer.recordView.cancel')}
              </UiButton>
              <UiButton
                type="button"
                className="primary"
                onClick={() => void stop()}
                disabled={busy}
              >
                {busy
                  ? t('ui.designer.recordView.sortingOutSteps')
                  : t('ui.designer.recordView.stopRecordingAndGenerateDraft')}
              </UiButton>
            </Space>
          </Flex>
          <Typography.Paragraph type="secondary">{copy.liveInstruction}</Typography.Paragraph>
          <Alert
            type="info"
            showIcon
            title={copy.liveAlertTitle}
            description={
              <Typography.Text code>
                {mode === 'browser'
                  ? url
                  : mode === 'desktop'
                    ? t('ui.designer.recordView.ctrlShiftF12CanAlsoEndRecording')
                    : device || t('ui.designer.mobileRecorder.device')}
              </Typography.Text>
            }
          />
          {mode === 'mobile' && mobileSteps.length > 0 ? (
            <div className="mobile-record-live-steps" style={{ marginTop: 12 }}>
              <Typography.Text type="secondary">
                {t('ui.designer.mobileRecorder.liveSteps')} {mobileSteps.length}
              </Typography.Text>
              <List
                size="small"
                style={{ maxHeight: 200, overflowY: 'auto' }}
                dataSource={mobileSteps.slice(-10)}
                renderItem={(item, index) => (
                  <List.Item>
                    <Space>
                      <Tag color="blue">
                        {mobileSteps.length - Math.min(10, mobileSteps.length) + index + 1}
                      </Tag>
                      <Typography.Text ellipsis style={{ maxWidth: 640 }}>
                        {describeMobileStep(item)}
                      </Typography.Text>
                    </Space>
                  </List.Item>
                )}
              />
              <Typography.Paragraph type="secondary" className="hint">
                {t('ui.designer.mobileRecorder.textHint')}
              </Typography.Paragraph>
            </div>
          ) : null}
        </UiCard>
      ) : null}

      {result ? (
        <UiCard className="record-card">
          <Flex align="center" justify="space-between" gap={12} className="card-head">
            <div>
              <Tag color="green">{t('ui.designer.recordView.recordingCompleted')}</Tag>
              <Typography.Title level={2}>
                {t('ui.designer.recordView.detected')} {result.workflow.nodes.length}{' '}
                {t('ui.designer.recordView.steps')}
              </Typography.Title>
            </div>
            <Space>
              <UiButton
                type="button"
                className="secondary"
                onClick={() => {
                  setResult(null);
                  setError('');
                }}
              >
                {t('ui.designer.recordView.reRecord')}
              </UiButton>
              <UiButton
                type="button"
                className="primary"
                onClick={() => onImport(result.workflow)}
                disabled={result.workflow.nodes.length === 0}
              >
                {t('ui.designer.recordView.importAsProcessDraft')}
              </UiButton>
            </Space>
          </Flex>
          {mode === 'browser' &&
          result.workflow.nodes.some((node) => node.type === 'browser.upload') ? (
            <Alert type="info" showIcon title={t('ui.designer.recordView.uploadPathHint')} />
          ) : null}
          <List
            size="small"
            dataSource={result.workflow.nodes}
            renderItem={(node, index) => (
              <List.Item>
                <List.Item.Meta
                  avatar={<Tag color="blue">{index + 1}</Tag>}
                  title={node.title || node.type}
                  description={node.type}
                />
              </List.Item>
            )}
          />
          <Typography.Paragraph type="secondary" className="hint">
            {t('ui.designer.recordView.afterImportingYouCanStillAdjustTheText')}
          </Typography.Paragraph>
        </UiCard>
      ) : null}
    </div>
  );
}
