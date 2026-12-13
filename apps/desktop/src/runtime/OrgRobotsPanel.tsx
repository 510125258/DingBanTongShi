import {
  App as AntdApp,
  Alert,
  Descriptions,
  Empty,
  Flex,
  Form,
  Image,
  List,
  Modal,
  Segmented,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { invoke } from '@tauri-apps/api/core';

import {
  changeOrgRobotStatus,
  createOrgRobot,
  createOrgRobotGroup,
  fetchOrgDevices,
  fetchOrgQueues,
  fetchOrgRobotGroups,
  fetchOrgRobots,
  heartbeatOrgRobot,
  loadCloudSession,
  setOrgRobotDraining,
  type CloudAdminSession,
  type OrgDevice,
  type OrgRobot,
  type OrgRobotGroup,
  type OrgWorkQueue,
} from '../cloud/cloudClient';
import { useRuntime } from './RuntimeContext';
import { loadFailureAlertConfig } from '../failureAlert';
import { AiFailureHelp } from './AiFailureHelp';
import { buildServiceConfig, hasServiceSchedules } from './serviceConfig';
import { buildServiceFailurePayload } from './aiExplain';
import type { ExecutionStep } from './model';
import { UiButton, UiCard, UiInput } from '../ui/antd';
import { t } from '../i18n';

interface OrgRobotsPanelProps {
  session: CloudAdminSession;
}

interface UnattendedServiceStatus {
  installed: boolean;
  running: boolean;
  state: string;
  servicePath: string;
  configPath: string;
  sessionPath: string;
}

interface ServiceAgentStatus {
  phase?: string;
  queueId?: string;
  robotId?: string | null;
  currentItem?: { id?: string; reference?: string | null; runId?: string } | null;
  lastPollAt?: string | null;
  lastError?: string | null;
  processed?: number;
  updatedAt?: string;
  waitingForUnlock?: boolean;
}

interface ServiceRun {
  runId?: string;
  source?: string;
  queueId?: string;
  itemId?: string;
  robotId?: string;
  taskName?: string;
  workflowId?: string;
  status?: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  steps?: ExecutionStep[];
  variables?: Record<string, unknown>;
  error?: {
    code?: string;
    message?: string;
    businessMessage?: string;
    businessCode?: string;
  } | null;
}

function robotStatusColor(status: OrgRobot['status']): string {
  if (status === 'online') return 'green';
  if (status === 'busy') return 'blue';
  if (status === 'draining') return 'orange';
  if (status === 'disabled') return 'red';
  return 'default';
}

function robotStatusLabel(status: OrgRobot['status']): string {
  if (status === 'online') return t('ui.runtime.orgRobotsPanel.online');
  if (status === 'busy') return t('ui.runtime.orgRobotsPanel.busy');
  if (status === 'draining') return t('ui.runtime.orgRobotsPanel.draining');
  if (status === 'disabled') return t('ui.runtime.orgRobotsPanel.disabled');
  return t('ui.runtime.orgRobotsPanel.offline');
}

export function OrgRobotsPanel({ session }: OrgRobotsPanelProps) {
  const { message } = AntdApp.useApp();
  const runtime = useRuntime();
  const [robots, setRobots] = useState<OrgRobot[]>([]);
  const [groups, setGroups] = useState<OrgRobotGroup[]>([]);
  const [devices, setDevices] = useState<OrgDevice[]>([]);
  const [queues, setQueues] = useState<OrgWorkQueue[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [robotName, setRobotName] = useState('');
  const [robotDeviceId, setRobotDeviceId] = useState('');
  const [robotGroupId, setRobotGroupId] = useState('');
  const [robotCapabilities, setRobotCapabilities] = useState('browser, desktop, excel');
  const [serviceStatus, setServiceStatus] = useState<UnattendedServiceStatus | null>(null);
  const [serviceAgent, setServiceAgent] = useState<ServiceAgentStatus | null>(null);
  const [serviceRuns, setServiceRuns] = useState<ServiceRun[]>([]);
  const [serviceBusy, setServiceBusy] = useState(false);
  const [serviceRunDetail, setServiceRunDetail] = useState<ServiceRun | null>(null);
  const [serviceLogsOpen, setServiceLogsOpen] = useState(false);
  const [serviceLogKind, setServiceLogKind] = useState<'agent' | 'service'>('agent');
  const [serviceLogText, setServiceLogText] = useState('');
  const [serviceLogLoading, setServiceLogLoading] = useState(false);
  const [serviceScreenshot, setServiceScreenshot] = useState<{
    path: string;
    dataUrl: string;
  } | null>(null);
  const [liveShot, setLiveShot] = useState<{ dataUrl: string; at: string } | null>(null);
  const [remoteKeys, setRemoteKeys] = useState('');
  const [remoteMode, setRemoteMode] = useState<'click' | 'scroll' | 'drag'>('click');
  const [remoteClipboard, setRemoteClipboard] = useState('');
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const wheelState = useRef({ at: 0, delta: 0 });
  const [hasDeviceSession] = useState(() => Boolean(loadCloudSession()));

  const refreshService = useCallback(async () => {
    try {
      const [status, agent, runs] = await Promise.all([
        invoke<UnattendedServiceStatus>('unattended_service_status'),
        invoke<ServiceAgentStatus | null>('unattended_service_agent_status'),
        invoke<ServiceRun[]>('unattended_service_runs', { limit: 50 }),
      ]);
      setServiceStatus(status);
      setServiceAgent(agent);
      setServiceRuns(runs);
    } catch {
      // Service commands are unavailable outside the packaged Tauri app.
    }
  }, []);

  useEffect(() => {
    void refreshService();
    const timer = window.setInterval(() => void refreshService(), 5000);
    return () => window.clearInterval(timer);
  }, [refreshService]);

  async function openServiceLogs(kind: 'agent' | 'service'): Promise<void> {
    setServiceLogsOpen(true);
    setServiceLogKind(kind);
    setServiceLogLoading(true);
    try {
      setServiceLogText(await invoke<string>('unattended_service_logs', { kind, limit: 300 }));
    } catch (cause) {
      setServiceLogText(t('ui.runtime.orgRobotsPanel.failedToReadLog', { value: String(cause) }));
    } finally {
      setServiceLogLoading(false);
    }
  }

  async function refreshServiceLogs(): Promise<void> {
    setServiceLogLoading(true);
    try {
      setServiceLogText(
        await invoke<string>('unattended_service_logs', {
          kind: serviceLogKind,
          limit: 300,
        }),
      );
    } catch (cause) {
      setServiceLogText(t('ui.runtime.orgRobotsPanel.failedToReadLog', { value: String(cause) }));
    } finally {
      setServiceLogLoading(false);
    }
  }

  async function openServiceScreenshot(path: string): Promise<void> {
    try {
      const dataUrl = await invoke<string>('unattended_service_screenshot', { path });
      setServiceScreenshot({ path, dataUrl });
    } catch (cause) {
      message.error(
        t('ui.runtime.orgRobotsPanel.failedToOpenScreenshot', { value: String(cause) }),
      );
    }
  }

  function serviceConfig(
    overrides: Partial<typeof runtime.unattendedConfig> = {},
  ): Record<string, unknown> {
    return buildServiceConfig(
      runtime.unattendedConfig,
      runtime.state,
      loadFailureAlertConfig(),
      overrides,
    );
  }

  async function syncServiceConfig(
    showMessage = true,
    overrides: Partial<typeof runtime.unattendedConfig> = {},
  ): Promise<boolean> {
    const session = loadCloudSession();
    if (!session) {
      if (showMessage) {
        message.warning(t('ui.runtime.orgRobotsPanel.ifYouDoNotHaveAnActivatedCloud'));
      }
      return false;
    }
    try {
      await invoke('unattended_service_write_config', {
        configJson: JSON.stringify(serviceConfig(overrides)),
        sessionJson: JSON.stringify(session),
      });
      if (showMessage) {
        message.success(t('ui.runtime.orgRobotsPanel.windowsServiceConfigurationSynchronized'));
      }
      return true;
    } catch (cause) {
      if (showMessage) {
        message.error(
          t('ui.runtime.orgRobotsPanel.failedToSyncServiceConfiguration', { value: String(cause) }),
        );
      }
      return false;
    }
  }

  useEffect(() => {
    if (!hasDeviceSession) {
      return;
    }
    const timer = window.setTimeout(() => void syncServiceConfig(false), 600);
    return () => window.clearTimeout(timer);
  }, [
    hasDeviceSession,
    runtime.unattendedConfig.mode,
    runtime.unattendedConfig.enabled,
    runtime.unattendedConfig.queueId,
    runtime.unattendedConfig.robotGroupId,
    runtime.unattendedConfig.intervalSeconds,
    runtime.tasks,
  ]);

  async function installService(): Promise<void> {
    if (!runtime.unattendedConfig.queueId && !hasServiceSchedules(runtime.state)) {
      message.warning(t('ui.runtime.orgRobotsPanel.pleaseSelectTheWorkQueueToConsumeFirst'));
      return;
    }
    const overrides = { mode: 'service' as const, enabled: true };
    runtime.updateUnattendedConfig(overrides);
    if (!(await syncServiceConfig(false, overrides))) {
      return;
    }
    setServiceBusy(true);
    try {
      await invoke('unattended_service_install');
      message.success(
        t('ui.runtime.orgRobotsPanel.theWindowsUnattendedServiceIsInstalledAndStarted'),
      );
      await refreshService();
    } catch (cause) {
      message.error(
        t('ui.runtime.orgRobotsPanel.failedToInstallService', { value: String(cause) }),
      );
    } finally {
      setServiceBusy(false);
    }
  }

  async function uninstallService(): Promise<void> {
    setServiceBusy(true);
    try {
      await invoke('unattended_service_uninstall');
      message.success(t('ui.runtime.orgRobotsPanel.windowsUnattendedServiceHasBeenUninstalled'));
      await refreshService();
    } catch (cause) {
      message.error(
        t('ui.runtime.orgRobotsPanel.failedToUninstallService', { value: String(cause) }),
      );
    } finally {
      setServiceBusy(false);
    }
  }

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextRobots, nextGroups, nextDevices, nextQueues] = await Promise.all([
        fetchOrgRobots(session),
        fetchOrgRobotGroups(session),
        fetchOrgDevices(session),
        fetchOrgQueues(session),
      ]);
      setRobots(nextRobots);
      setGroups(nextGroups);
      setDevices(nextDevices);
      setQueues(nextQueues);
    } catch (cause) {
      setError(t('ui.runtime.orgRobotsPanel.failedToReadRobot', { value: String(cause) }));
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void load();
  }, [load]);

  async function createGroup(): Promise<void> {
    const name = groupName.trim();
    if (!name) {
      message.warning(t('ui.runtime.orgRobotsPanel.pleaseFillInTheRobotGroupName'));
      return;
    }
    try {
      const group = await createOrgRobotGroup(session, { name });
      setGroupName('');
      await load();
      message.success(t('ui.runtime.orgRobotsPanel.robotGroupCreated', { name: group.name }));
    } catch (cause) {
      message.error(
        t('ui.runtime.orgRobotsPanel.failedToCreateRobotGroup', { value: String(cause) }),
      );
    }
  }

  async function createRobot(): Promise<void> {
    const name = robotName.trim();
    if (!name) {
      message.warning(t('ui.runtime.orgRobotsPanel.pleaseFillInTheRobotName'));
      return;
    }
    try {
      await createOrgRobot(session, {
        name,
        deviceId: robotDeviceId || undefined,
        groupId: robotGroupId || undefined,
        capabilities: robotCapabilities
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
      });
      setRobotName('');
      await load();
      message.success(t('ui.runtime.orgRobotsPanel.createdRobot', { name: name }));
    } catch (cause) {
      message.error(t('ui.runtime.orgRobotsPanel.failedToCreateRobot', { value: String(cause) }));
    }
  }

  async function setStatus(
    robot: OrgRobot,
    status: 'online' | 'offline' | 'disabled',
  ): Promise<void> {
    try {
      await changeOrgRobotStatus(session, robot.id, status);
      await load();
      message.success(t('ui.runtime.orgRobotsPanel.robotStatusUpdated', { name: robot.name }));
    } catch (cause) {
      message.error(
        t('ui.runtime.orgRobotsPanel.failedToUpdateRobotStatus', { value: String(cause) }),
      );
    }
  }

  async function setDraining(robot: OrgRobot, draining: boolean): Promise<void> {
    try {
      await setOrgRobotDraining(session, robot.id, draining);
      await load();
      message.success(
        draining
          ? t('ui.runtime.orgRobotsPanel.robotDrainingStarted', { name: robot.name })
          : t('ui.runtime.orgRobotsPanel.robotDrainingStopped', { name: robot.name }),
      );
    } catch (cause) {
      message.error(
        t('ui.runtime.orgRobotsPanel.failedToUpdateRobotDraining', { value: String(cause) }),
      );
    }
  }

  async function heartbeat(robot: OrgRobot): Promise<void> {
    try {
      await heartbeatOrgRobot(session, robot.id, {
        status: robot.status === 'busy' ? 'busy' : 'online',
        capabilities: robot.capabilities,
      });
      await load();
      message.success(
        t('ui.runtime.orgRobotsPanel.refreshedHeartbeatForRobot', { name: robot.name }),
      );
    } catch (cause) {
      message.error(
        t('ui.runtime.orgRobotsPanel.failedToRefreshHeartbeat', { value: String(cause) }),
      );
    }
  }

  const groupNameById = new Map(groups.map((group) => [group.id, group.name]));
  const isServiceAgentRunning = Boolean(
    serviceStatus?.running &&
    serviceAgent?.phase === 'running' &&
    serviceAgent.updatedAt &&
    Date.now() - new Date(serviceAgent.updatedAt).getTime() < 60_000,
  );
  useEffect(() => {
    if (!isServiceAgentRunning) {
      setLiveShot(null);
      return;
    }
    let active = true;
    const poll = () => {
      void invoke<string | null>('unattended_service_live_screenshot')
        .then((dataUrl) => {
          if (active && dataUrl) {
            setLiveShot({ dataUrl, at: new Date().toLocaleTimeString('zh-CN') });
          }
        })
        .catch(() => {
          // The agent may not have produced a frame yet.
        });
    };
    poll();
    const timer = window.setInterval(poll, 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [isServiceAgentRunning]);

  const serviceAgentFresh = Boolean(
    serviceStatus?.running &&
    serviceAgent?.updatedAt &&
    Date.now() - new Date(serviceAgent.updatedAt).getTime() < 60_000,
  );
  const servicePhaseLabel = serviceAgentFresh
    ? serviceAgent?.phase === 'running'
      ? t('ui.runtime.orgRobotsPanel.executing')
      : serviceAgent?.phase === 'polling'
        ? t('ui.runtime.orgRobotsPanel.polling')
        : serviceAgent?.phase === 'connecting'
          ? t('ui.runtime.orgRobotsPanel.connecting')
          : serviceAgent?.phase === 'error'
            ? t('ui.runtime.orgRobotsPanel.abnormal')
            : serviceAgent?.phase === 'idle'
              ? t('ui.runtime.orgRobotsPanel.suspended')
              : serviceAgent?.phase === 'waiting-config'
                ? t('ui.runtime.orgRobotsPanel.waitForConfiguration')
                : serviceAgent?.phase === 'starting'
                  ? t('ui.runtime.orgRobotsPanel.starting')
                  : t('ui.runtime.orgRobotsPanel.notRunning')
    : t('ui.runtime.orgRobotsPanel.notRunning');
  const serviceStatusLabel = !serviceStatus
    ? t('ui.runtime.orgRobotsPanel.underDetection')
    : serviceStatus.running
      ? t('ui.runtime.orgRobotsPanel.running')
      : serviceStatus.installed
        ? t('ui.runtime.orgRobotsPanel.stopped')
        : t('ui.runtime.orgRobotsPanel.notInstalled');
  const serviceSuccessCount = serviceRuns.filter((run) => run.status === 'success').length;
  const serviceFailureCount = serviceRuns.filter((run) => run.status !== 'success').length;

  const agentPhaseLabel =
    runtime.unattended.phase === 'disabled'
      ? t('ui.runtime.orgRobotsPanel.notEnabled')
      : runtime.unattended.phase === 'connecting'
        ? t('ui.runtime.orgRobotsPanel.connecting')
        : runtime.unattended.phase === 'polling'
          ? t('ui.runtime.orgRobotsPanel.polling')
          : runtime.unattended.phase === 'running'
            ? t('ui.runtime.orgRobotsPanel.executing')
            : t('ui.runtime.orgRobotsPanel.abnormal');

  async function sendRemoteInput(
    action:
      | 'click'
      | 'doubleClick'
      | 'rightClick'
      | 'keys'
      | 'scroll'
      | 'drag'
      | 'clipboardSet'
      | 'clipboardGet',
    x?: number,
    y?: number,
    keys?: string,
    x2?: number,
    y2?: number,
    delta?: number,
    text?: string,
  ): Promise<boolean> {
    try {
      await invoke('unattended_service_send_input', {
        action,
        x: x ?? null,
        y: y ?? null,
        x2: x2 ?? null,
        y2: y2 ?? null,
        delta: delta ?? null,
        keys: keys ?? null,
        text: text ?? null,
      });
      return true;
    } catch (cause) {
      message.error(t('ui.runtime.orgRobotsPanel.remoteOperationFailed', { value: String(cause) }));
      return false;
    }
  }

  async function sendRemoteClipboard(): Promise<void> {
    if (!remoteClipboard) {
      return;
    }
    if (
      await sendRemoteInput(
        'clipboardSet',
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        remoteClipboard,
      )
    ) {
      message.success(t('ui.runtime.orgRobotsPanel.clipboardSent'));
    }
  }

  async function refreshRemoteClipboard(): Promise<void> {
    await sendRemoteInput('clipboardGet');
    await new Promise((resolve) => setTimeout(resolve, 1200));
    try {
      const value = await invoke<{ text?: string } | null>('unattended_service_read_clipboard');
      if (value?.text) {
        setRemoteClipboard(value.text);
        message.success(t('ui.runtime.orgRobotsPanel.clipboardRead'));
      } else {
        message.info(t('ui.runtime.orgRobotsPanel.clipboardEmpty'));
      }
    } catch (cause) {
      message.error(t('ui.runtime.orgRobotsPanel.clipboardReadFailed', { value: String(cause) }));
    }
  }

  function imagePoint(event: { currentTarget: HTMLElement; clientX: number; clientY: number }): {
    x: number;
    y: number;
  } {
    const element = event.currentTarget as HTMLElement;
    const image =
      (element.querySelector('img') as HTMLImageElement | null) ??
      (element.tagName === 'IMG' ? (element as HTMLImageElement) : null);
    if (!image) {
      return { x: 0, y: 0 };
    }
    const rect = image.getBoundingClientRect();
    const scale = image.naturalWidth / Math.max(1, rect.width);
    return {
      x: Math.round((event.clientX - rect.left) * scale),
      y: Math.round((event.clientY - rect.top) * scale),
    };
  }

  function handleLiveWheel(event: ReactWheelEvent<HTMLElement>): void {
    if (remoteMode !== 'scroll') {
      return;
    }
    const point = imagePoint(event);
    const state = wheelState.current;
    state.delta += event.deltaY > 0 ? -1 : 1;
    const now = Date.now();
    if (now - state.at < 180) {
      return;
    }
    const delta = Math.max(-20, Math.min(20, state.delta));
    state.at = now;
    state.delta = 0;
    void sendRemoteInput('scroll', point.x, point.y, undefined, undefined, undefined, delta);
  }

  function handleLivePointerDown(event: ReactPointerEvent<HTMLElement>): void {
    if (remoteMode !== 'drag') {
      return;
    }
    dragStart.current = imagePoint(event);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function handleLivePointerUp(event: ReactPointerEvent<HTMLElement>): void {
    if (remoteMode !== 'drag') {
      return;
    }
    const start = dragStart.current;
    dragStart.current = null;
    if (!start) {
      return;
    }
    const end = imagePoint(event);
    if (Math.hypot(end.x - start.x, end.y - start.y) < 3) {
      return;
    }
    void sendRemoteInput('drag', start.x, start.y, undefined, end.x, end.y);
  }

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <UiCard className="unattended-panel">
        <Flex align="flex-start" justify="space-between" gap={12} wrap>
          <div>
            <Typography.Title level={2}>
              {t('ui.runtime.orgRobotsPanel.localUnattended')}
            </Typography.Title>
            <Typography.Paragraph type="secondary">
              {t('ui.runtime.orgRobotsPanel.asARobotTheClientContinuouslyPollsThe')}
            </Typography.Paragraph>
          </div>
          <Tag
            color={
              runtime.unattended.phase === 'running'
                ? 'blue'
                : runtime.unattended.phase === 'error'
                  ? 'red'
                  : runtime.unattended.phase === 'polling'
                    ? 'green'
                    : 'default'
            }
          >
            {agentPhaseLabel}
          </Tag>
        </Flex>

        <div className="robot-settings-grid">
          <div className="robot-setting">
            <span className="robot-setting-label">
              {t('ui.runtime.orgRobotsPanel.operationMode')}
            </span>
            <Segmented
              value={runtime.unattendedConfig.mode}
              onChange={(value) => {
                const mode = value === 'service' ? 'service' : 'app';
                runtime.updateUnattendedConfig({ mode });
                void syncServiceConfig(false, { mode });
                if (mode === 'service' && !serviceStatus?.installed) {
                  message.info(
                    t('ui.runtime.orgRobotsPanel.pleaseInstallAWindowsServiceServiceOrientedConfi'),
                  );
                }
              }}
              options={[
                { value: 'app', label: t('ui.runtime.orgRobotsPanel.inApp') },
                { value: 'service', label: t('ui.runtime.orgRobotsPanel.windowsServices') },
              ]}
            />
          </div>
          <div className="robot-setting">
            <span className="robot-setting-label">
              {runtime.unattendedConfig.mode === 'service'
                ? t('ui.runtime.orgRobotsPanel.serviceAgent')
                : t('ui.runtime.orgRobotsPanel.inAppProxy')}
            </span>
            <Switch
              checked={runtime.unattendedConfig.enabled}
              onChange={(checked) => {
                if (
                  checked &&
                  !runtime.unattendedConfig.queueId &&
                  !hasServiceSchedules(runtime.state)
                ) {
                  message.warning(
                    t('ui.runtime.orgRobotsPanel.pleaseSelectTheWorkQueueToConsumeFirst'),
                  );
                  return;
                }
                runtime.updateUnattendedConfig({ enabled: checked });
              }}
              aria-label={t('ui.runtime.orgRobotsPanel.enableLocalUnattended')}
            />
          </div>
          <div className="robot-setting">
            <span className="robot-setting-label">
              {t('ui.runtime.orgRobotsPanel.consumeQueue')}
            </span>
            <Select
              value={runtime.unattendedConfig.queueId || undefined}
              onChange={(queueId) => runtime.updateUnattendedConfig({ queueId })}
              placeholder={t('ui.runtime.orgRobotsPanel.selectConsumptionQueue')}
              options={queues.map((queue) => ({
                value: queue.id,
                label: t('ui.runtime.orgRobotsPanel.pending', {
                  name: queue.name,
                  pending: queue.stats.pending,
                }),
              }))}
            />
          </div>
          <div className="robot-setting">
            <span className="robot-setting-label">
              {t('ui.runtime.orgRobotsPanel.robotGroupOptional')}
            </span>
            <Select
              allowClear
              value={runtime.unattendedConfig.robotGroupId || undefined}
              onChange={(robotGroupId) =>
                runtime.updateUnattendedConfig({ robotGroupId: robotGroupId ?? '' })
              }
              placeholder={t('ui.runtime.orgRobotsPanel.robotGroupOptional')}
              options={groups.map((group) => ({ value: group.id, label: group.name }))}
            />
          </div>
          <div className="robot-setting">
            <span className="robot-setting-label">
              {t('ui.runtime.orgRobotsPanel.serviceDisplayBrowser')}
            </span>
            <Switch
              checked={runtime.unattendedConfig.showBrowser}
              onChange={(showBrowser) => runtime.updateUnattendedConfig({ showBrowser })}
              aria-label={t('ui.runtime.orgRobotsPanel.displayBrowserWindowWhenServiceIsRunning')}
            />
          </div>
          <div className="robot-setting">
            <span className="robot-setting-label">
              {t('ui.runtime.orgRobotsPanel.pollingInterval')}
            </span>
            <Select
              value={runtime.unattendedConfig.intervalSeconds}
              onChange={(intervalSeconds) => runtime.updateUnattendedConfig({ intervalSeconds })}
              options={[
                { value: 3, label: t('ui.runtime.orgRobotsPanel.every3Seconds') },
                { value: 5, label: t('ui.runtime.orgRobotsPanel.every5Seconds') },
                { value: 10, label: t('ui.runtime.orgRobotsPanel.every10Seconds') },
                { value: 30, label: t('ui.runtime.orgRobotsPanel.every30Seconds') },
                { value: 60, label: t('ui.runtime.orgRobotsPanel.every60Seconds') },
              ]}
            />
          </div>
        </div>

        <div className="robot-status-strip">
          <Tag color="blue">
            {t('ui.runtime.orgRobotsPanel.processed')} {runtime.unattended.processed}
          </Tag>
          {runtime.unattended.robotId ? (
            <Tag>
              {t('ui.runtime.orgRobotsPanel.robot')} {runtime.unattended.robotId}
            </Tag>
          ) : null}
          {runtime.unattended.currentItem ? (
            <Tag color="blue">
              {t('ui.runtime.orgRobotsPanel.current')}
              {runtime.unattended.currentItem.reference ?? runtime.unattended.currentItem.id}
            </Tag>
          ) : null}
          {runtime.unattended.lastPollAt ? (
            <Typography.Text type="secondary">
              {t('ui.runtime.orgRobotsPanel.lastPoll')}{' '}
              {new Date(runtime.unattended.lastPollAt).toLocaleTimeString('zh-CN')}
            </Typography.Text>
          ) : null}
          {runtime.unattendedConfig.mode === 'app' && runtime.unattended.phase === 'running' ? (
            <UiButton
              type="button"
              danger
              className="robot-status-action"
              onClick={() => {
                runtime.cancelUnattended();
                message.info(t('ui.runtime.orgRobotsPanel.stoppingCurrentUnattendedTask'));
              }}
            >
              {t('ui.runtime.orgRobotsPanel.stopCurrentTask')}
            </UiButton>
          ) : null}
        </div>

        {runtime.unattended.lastError ? (
          <Alert type="warning" showIcon title={runtime.unattended.lastError} />
        ) : null}
        <Typography.Paragraph type="secondary" className="hint">
          {t('ui.runtime.orgRobotsPanel.theUnattendedAgentUsesTheNativelyActivatedCloud')}
          {runtime.unattendedConfig.mode === 'service'
            ? t('ui.runtime.orgRobotsPanel.windowsServicesStartTheAgentInTheCurrent')
            : t('ui.runtime.orgRobotsPanel.theInAppAgentRunsWithTheClient')}
        </Typography.Paragraph>
      </UiCard>

      <UiCard className="unattended-service-panel">
        <Flex align="flex-start" justify="space-between" gap={12} wrap>
          <div>
            <Typography.Title level={2}>
              {t('ui.runtime.orgRobotsPanel.windowsServiceUnattended')}
            </Typography.Title>
            <Typography.Paragraph type="secondary">
              {t('ui.runtime.orgRobotsPanel.afterInstallationAsAWindowsServiceTheAgent')}
            </Typography.Paragraph>
          </div>
          <Tag
            color={
              serviceStatus?.running ? 'green' : serviceStatus?.installed ? 'orange' : 'default'
            }
          >
            {serviceStatusLabel}
          </Tag>
        </Flex>

        {!hasDeviceSession ? (
          <Alert
            type="warning"
            showIcon
            title={t('ui.runtime.orgRobotsPanel.thereIsNoActivatedCloudDeviceIdentityAnd')}
          />
        ) : null}

        <div className="service-toolbar">
          <div className="service-states">
            <Tag
              color={serviceAgentFresh && serviceAgent?.phase === 'running' ? 'blue' : 'default'}
            >
              {t('ui.runtime.orgRobotsPanel.proxy')}
              {servicePhaseLabel}
            </Tag>
            {serviceAgentFresh && serviceAgent?.waitingForUnlock ? (
              <Tag color="orange">
                {t('ui.runtime.orgRobotsPanel.desktopLockedWaitingForUnlock')}
              </Tag>
            ) : null}
            {serviceAgentFresh && typeof serviceAgent?.processed === 'number' ? (
              <Tag color="blue">
                {t('ui.runtime.orgRobotsPanel.processed')} {serviceAgent.processed}
              </Tag>
            ) : null}
            {serviceAgentFresh && serviceAgent?.robotId ? (
              <Tag>
                {t('ui.runtime.orgRobotsPanel.robot')} {serviceAgent.robotId}
              </Tag>
            ) : null}
            {serviceAgentFresh && serviceAgent?.lastPollAt ? (
              <Typography.Text type="secondary">
                {t('ui.runtime.orgRobotsPanel.lastPoll')}{' '}
                {new Date(serviceAgent.lastPollAt).toLocaleTimeString('zh-CN')}
              </Typography.Text>
            ) : null}
            {serviceAgentFresh && serviceAgent?.currentItem ? (
              <Tag color="blue">
                {t('ui.runtime.orgRobotsPanel.current')}
                {serviceAgent.currentItem.reference ??
                  serviceAgent.currentItem.id ??
                  t('ui.runtime.orgRobotsPanel.queueItem')}
              </Tag>
            ) : null}
            {serviceAgentFresh && serviceAgent?.phase === 'running' && serviceAgent.currentItem ? (
              <UiButton
                type="button"
                danger
                onClick={() => {
                  void invoke('unattended_service_cancel_run', {
                    itemId: serviceAgent.currentItem?.id,
                    runId: serviceAgent.currentItem?.runId,
                  })
                    .then(() =>
                      message.info(t('ui.runtime.orgRobotsPanel.aStopRequestHasBeenSentAndThe')),
                    )
                    .catch((cause: unknown) =>
                      message.error(
                        t('ui.runtime.orgRobotsPanel.failedToStopServiceTask', {
                          value: String(cause),
                        }),
                      ),
                    );
                }}
              >
                {t('ui.runtime.orgRobotsPanel.stopCurrentTask')}
              </UiButton>
            ) : null}
          </div>
          <Space wrap>
            <UiButton
              type="button"
              className="secondary"
              disabled={serviceBusy}
              onClick={() => void syncServiceConfig()}
            >
              {t('ui.runtime.orgRobotsPanel.syncServiceConfiguration')}
            </UiButton>
            <UiButton
              type="button"
              className="primary"
              disabled={serviceBusy || !runtime.unattendedConfig.queueId}
              onClick={() => void installService()}
            >
              {serviceBusy
                ? t('ui.runtime.orgRobotsPanel.processing')
                : serviceStatus?.installed
                  ? t('ui.runtime.orgRobotsPanel.reinstallStart')
                  : t('ui.runtime.orgRobotsPanel.installAndStartTheService')}
            </UiButton>
            {serviceStatus?.installed ? (
              <UiButton
                type="button"
                className="danger"
                disabled={serviceBusy}
                onClick={() => void uninstallService()}
              >
                {t('ui.runtime.orgRobotsPanel.uninstallAService')}
              </UiButton>
            ) : null}
          </Space>
        </div>

        {serviceAgentFresh && serviceAgent?.lastError ? (
          <Alert type="warning" showIcon title={serviceAgent.lastError} />
        ) : null}

        {liveShot ? (
          <div className="service-live-view">
            <Flex align="center" justify="space-between" gap={8}>
              <Typography.Text strong>{t('ui.runtime.orgRobotsPanel.liveView')}</Typography.Text>
              <Typography.Text type="secondary">
                {t('ui.runtime.orgRobotsPanel.refreshesInAbout25Seconds')} {liveShot.at}
              </Typography.Text>
            </Flex>
            <Segmented
              size="small"
              style={{ marginTop: 8 }}
              value={remoteMode}
              onChange={(value) => setRemoteMode(value as 'click' | 'scroll' | 'drag')}
              options={[
                { value: 'click', label: t('ui.runtime.orgRobotsPanel.remoteInputClick') },
                { value: 'scroll', label: t('ui.runtime.orgRobotsPanel.remoteInputScroll') },
                { value: 'drag', label: t('ui.runtime.orgRobotsPanel.remoteInputDrag') },
              ]}
            />
            <Image
              src={liveShot.dataUrl}
              alt={t('ui.runtime.orgRobotsPanel.serviceTaskRealTimeScreen')}
              preview={false}
              style={{
                maxHeight: 360,
                objectFit: 'contain',
                cursor: remoteMode === 'drag' ? 'grab' : 'crosshair',
                touchAction: 'none',
              }}
              onClick={(event) => {
                if (remoteMode !== 'click') {
                  return;
                }
                const point = imagePoint(event);
                void sendRemoteInput('click', point.x, point.y);
              }}
              onDoubleClick={(event) => {
                if (remoteMode !== 'click') {
                  return;
                }
                const point = imagePoint(event);
                void sendRemoteInput('doubleClick', point.x, point.y);
              }}
              onContextMenu={(event) => {
                if (remoteMode !== 'click') {
                  return;
                }
                event.preventDefault();
                const point = imagePoint(event);
                void sendRemoteInput('rightClick', point.x, point.y);
              }}
              onWheel={handleLiveWheel}
              onPointerDown={handleLivePointerDown}
              onPointerUp={handleLivePointerUp}
            />
            <Space.Compact style={{ width: '100%', marginTop: 8 }}>
              <UiInput
                value={remoteKeys}
                onChange={(event) => setRemoteKeys(event.target.value)}
                placeholder={t('ui.runtime.orgRobotsPanel.remoteKeystrokesSuchAsEnterOrCtrlS')}
                onPressEnter={() => {
                  if (remoteKeys.trim()) {
                    void sendRemoteInput('keys', undefined, undefined, remoteKeys);
                    setRemoteKeys('');
                  }
                }}
              />
              <UiButton
                type="button"
                className="secondary"
                onClick={() => {
                  if (remoteKeys.trim()) {
                    void sendRemoteInput('keys', undefined, undefined, remoteKeys);
                    setRemoteKeys('');
                  }
                }}
              >
                {t('ui.runtime.orgRobotsPanel.sendButton')}
              </UiButton>
            </Space.Compact>
            <Space.Compact style={{ width: '100%', marginTop: 8 }}>
              <UiInput
                value={remoteClipboard}
                onChange={(event) => setRemoteClipboard(event.target.value)}
                placeholder={t('ui.runtime.orgRobotsPanel.remoteClipboardPlaceholder')}
              />
              <UiButton
                type="button"
                className="secondary"
                onClick={() => void sendRemoteClipboard()}
              >
                {t('ui.runtime.orgRobotsPanel.clipboardSend')}
              </UiButton>
              <UiButton
                type="button"
                className="secondary"
                onClick={() => void refreshRemoteClipboard()}
              >
                {t('ui.runtime.orgRobotsPanel.clipboardReadButton')}
              </UiButton>
            </Space.Compact>
            <Typography.Paragraph type="secondary" className="hint">
              {t('ui.runtime.orgRobotsPanel.clickOnTheScreenToSendALeft')}
            </Typography.Paragraph>
          </div>
        ) : isServiceAgentRunning ? (
          <Typography.Paragraph type="secondary" className="hint">
            {t('ui.runtime.orgRobotsPanel.obtainingTheRealTimePictureOfTheService')}
          </Typography.Paragraph>
        ) : null}

        <div className="service-paths">
          <div className="service-path-row">
            <span>{t('ui.runtime.orgRobotsPanel.serviceProgram')}</span>
            <code>
              {serviceStatus?.servicePath || t('ui.runtime.orgRobotsPanel.underDetection')}
            </code>
          </div>
          <div className="service-path-row">
            <span>{t('ui.runtime.orgRobotsPanel.configurationFile')}</span>
            <code>
              {serviceStatus?.configPath || t('ui.runtime.orgRobotsPanel.underDetection')}
            </code>
          </div>
          <Typography.Text type="secondary">
            {t('ui.runtime.orgRobotsPanel.administratorAuthorizationIsRequiredForInstallat')}
          </Typography.Text>
        </div>

        <div className="service-runs-head">
          <div className="queue-stats service-run-stats">
            <div className="queue-stat">
              <span>{t('ui.runtime.orgRobotsPanel.recentlyRun')}</span>
              <strong>{serviceRuns.length}</strong>
            </div>
            <div className="queue-stat queue-stat-success">
              <span>{t('ui.runtime.orgRobotsPanel.successful')}</span>
              <strong>{serviceSuccessCount}</strong>
            </div>
            <div className="queue-stat queue-stat-failed">
              <span>{t('ui.runtime.orgRobotsPanel.failed')}</span>
              <strong>{serviceFailureCount}</strong>
            </div>
          </div>
          <Space wrap>
            <UiButton
              type="button"
              className="secondary"
              onClick={() => void openServiceLogs('agent')}
            >
              {t('ui.runtime.orgRobotsPanel.proxyLog')}
            </UiButton>
            <UiButton
              type="button"
              className="secondary"
              onClick={() => void openServiceLogs('service')}
            >
              {t('ui.runtime.orgRobotsPanel.serviceLog')}
            </UiButton>
          </Space>
        </div>

        {serviceRuns.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t('ui.runtime.orgRobotsPanel.theServiceHasNoRunRecordsYet')}
          />
        ) : (
          <Table<ServiceRun>
            size="small"
            rowKey={(run) => run.runId ?? run.itemId ?? Math.random().toString(36)}
            pagination={false}
            scroll={{ x: 720 }}
            dataSource={serviceRuns}
            columns={[
              {
                title: t('ui.runtime.orgRobotsPanel.status'),
                dataIndex: 'status',
                width: 90,
                render: (status: string) => (
                  <Tag color={status === 'success' ? 'green' : 'red'}>
                    {status === 'success'
                      ? t('ui.runtime.orgRobotsPanel.successful')
                      : t('ui.runtime.orgRobotsPanel.failed')}
                  </Tag>
                ),
              },
              {
                title: t('ui.runtime.orgRobotsPanel.task'),
                dataIndex: 'taskName',
                render: (value: string | undefined, run) =>
                  value ||
                  run.itemId ||
                  run.runId ||
                  t('ui.runtime.orgRobotsPanel.unattendedTasks'),
              },
              {
                title: t('ui.runtime.orgRobotsPanel.startTime'),
                dataIndex: 'startedAt',
                width: 170,
                render: (value: string | undefined) =>
                  value ? new Date(value).toLocaleString('zh-CN') : '—',
              },
              {
                title: t('ui.runtime.orgRobotsPanel.timeConsuming'),
                dataIndex: 'durationMs',
                width: 90,
                render: (value: number | undefined) =>
                  typeof value === 'number' ? `${(value / 1000).toFixed(1)}s` : '—',
              },
              {
                title: t('ui.runtime.orgRobotsPanel.robot'),
                dataIndex: 'robotId',
                width: 190,
                render: (value: string | undefined) => value || '—',
              },
              {
                title: t('ui.runtime.orgRobotsPanel.operation'),
                width: 90,
                render: (_value, run) => (
                  <UiButton
                    type="button"
                    className="secondary small"
                    onClick={() => setServiceRunDetail(run)}
                  >
                    {t('ui.runtime.orgRobotsPanel.details')}
                  </UiButton>
                ),
              },
            ]}
          />
        )}

        <Modal
          open={serviceRunDetail !== null}
          width={760}
          title={t('ui.runtime.orgRobotsPanel.serviceRunDetails', {
            value: serviceRunDetail?.taskName ?? '',
          })}
          onCancel={() => setServiceRunDetail(null)}
          footer={
            <Space wrap>
              {serviceRunDetail?.status !== 'success' ? (
                <AiFailureHelp payload={buildServiceFailurePayload(serviceRunDetail ?? {})} />
              ) : null}
              <UiButton type="button" className="primary" onClick={() => setServiceRunDetail(null)}>
                {t('ui.runtime.orgRobotsPanel.close')}
              </UiButton>
            </Space>
          }
          destroyOnHidden
        >
          {serviceRunDetail ? (
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              <Descriptions
                size="small"
                column={2}
                items={[
                  {
                    key: 'status',
                    label: t('ui.runtime.orgRobotsPanel.status'),
                    children:
                      serviceRunDetail.status === 'success'
                        ? t('ui.runtime.orgRobotsPanel.successful')
                        : t('ui.runtime.orgRobotsPanel.failed'),
                  },
                  {
                    key: 'duration',
                    label: t('ui.runtime.orgRobotsPanel.timeConsuming'),
                    children:
                      typeof serviceRunDetail.durationMs === 'number'
                        ? t('ui.runtime.orgRobotsPanel.seconds', {
                            value: (serviceRunDetail.durationMs / 1000).toFixed(1),
                          })
                        : '—',
                  },
                  { key: 'run', label: 'Run ID', children: serviceRunDetail.runId ?? '—' },
                  {
                    key: 'item',
                    label: t('ui.runtime.orgRobotsPanel.queueItem'),
                    children: serviceRunDetail.itemId ?? '—',
                  },
                  {
                    key: 'queue',
                    label: t('ui.runtime.orgRobotsPanel.queue'),
                    children: serviceRunDetail.queueId ?? '—',
                  },
                  {
                    key: 'robot',
                    label: t('ui.runtime.orgRobotsPanel.robot'),
                    children: serviceRunDetail.robotId ?? '—',
                  },
                  {
                    key: 'workflow',
                    label: t('ui.runtime.orgRobotsPanel.process'),
                    children: serviceRunDetail.workflowId ?? '—',
                  },
                  {
                    key: 'started',
                    label: t('ui.runtime.orgRobotsPanel.startTime'),
                    children: serviceRunDetail.startedAt
                      ? new Date(serviceRunDetail.startedAt).toLocaleString('zh-CN')
                      : '—',
                  },
                ]}
              />
              {serviceRunDetail.error ? (
                <Alert
                  type="error"
                  showIcon
                  title={
                    serviceRunDetail.error.businessMessage ||
                    serviceRunDetail.error.message ||
                    t('ui.runtime.orgRobotsPanel.executionFailed')
                  }
                  description={serviceRunDetail.error.code}
                />
              ) : null}
              <div>
                <Typography.Text strong>{t('ui.runtime.orgRobotsPanel.step')}</Typography.Text>
                <List
                  size="small"
                  dataSource={serviceRunDetail.steps ?? []}
                  locale={{ emptyText: t('ui.runtime.orgRobotsPanel.noStepsAreRecorded') }}
                  renderItem={(step, index) => (
                    <List.Item>
                      <Space wrap>
                        <Tag color="blue">{index + 1}</Tag>
                        <Tag
                          color={
                            step.status === 'success'
                              ? 'green'
                              : step.status === 'failed'
                                ? 'red'
                                : 'default'
                          }
                        >
                          {step.status === 'success'
                            ? t('ui.runtime.orgRobotsPanel.successful')
                            : step.status === 'failed'
                              ? t('ui.runtime.orgRobotsPanel.failed')
                              : t('ui.runtime.orgRobotsPanel.skip')}
                        </Tag>
                        <Typography.Text>{step.title ?? step.nodeType}</Typography.Text>
                        <Typography.Text type="secondary">{step.durationMs}ms</Typography.Text>
                        {step.error ? (
                          <Typography.Text type="danger">
                            {step.error.businessMessage || step.error.message}
                          </Typography.Text>
                        ) : null}
                        {step.screenshot ? (
                          <UiButton
                            type="button"
                            className="secondary"
                            onClick={() => void openServiceScreenshot(step.screenshot!)}
                          >
                            {t('ui.runtime.orgRobotsPanel.screenshot')}
                          </UiButton>
                        ) : null}
                      </Space>
                    </List.Item>
                  )}
                />
              </div>
              {serviceRunDetail.variables && Object.keys(serviceRunDetail.variables).length > 0 ? (
                <div>
                  <Typography.Text strong>
                    {t('ui.runtime.orgRobotsPanel.variableSnapshot')}
                  </Typography.Text>
                  <pre className="data-preview-block">
                    {JSON.stringify(serviceRunDetail.variables, null, 2)}
                  </pre>
                </div>
              ) : null}
            </Space>
          ) : null}
        </Modal>

        <Modal
          open={serviceLogsOpen}
          width={820}
          title={t('ui.runtime.orgRobotsPanel.unattendedLogs', {
            value:
              serviceLogKind === 'service'
                ? t('ui.runtime.orgRobotsPanel.service')
                : t('ui.runtime.orgRobotsPanel.proxy2'),
          })}
          onCancel={() => setServiceLogsOpen(false)}
          footer={
            <Space>
              <UiButton
                type="button"
                className="secondary"
                disabled={serviceLogLoading}
                onClick={() => void refreshServiceLogs()}
              >
                {t('ui.runtime.orgRobotsPanel.refresh')}
              </UiButton>
              <UiButton type="button" className="primary" onClick={() => setServiceLogsOpen(false)}>
                {t('ui.runtime.orgRobotsPanel.close')}
              </UiButton>
            </Space>
          }
          destroyOnHidden
        >
          <Space style={{ marginBottom: 10 }}>
            <Segmented
              value={serviceLogKind}
              onChange={(value) => void openServiceLogs(value === 'service' ? 'service' : 'agent')}
              options={[
                { value: 'agent', label: t('ui.runtime.orgRobotsPanel.proxyLog') },
                { value: 'service', label: t('ui.runtime.orgRobotsPanel.serviceLog') },
              ]}
            />
            {serviceLogLoading ? (
              <Typography.Text type="secondary">
                {t('ui.runtime.orgRobotsPanel.reading')}
              </Typography.Text>
            ) : null}
          </Space>
          <pre className="data-preview-block service-log-view">
            {serviceLogText || t('ui.runtime.orgRobotsPanel.noLogsYet')}
          </pre>
        </Modal>

        <Modal
          open={serviceScreenshot !== null}
          width={900}
          title={t('ui.runtime.orgRobotsPanel.serviceFailureScreenshot')}
          onCancel={() => setServiceScreenshot(null)}
          footer={
            <UiButton type="button" className="primary" onClick={() => setServiceScreenshot(null)}>
              {t('ui.runtime.orgRobotsPanel.close')}
            </UiButton>
          }
          destroyOnHidden
        >
          {serviceScreenshot ? (
            <img
              src={serviceScreenshot.dataUrl}
              alt={t('ui.runtime.orgRobotsPanel.serviceOperationScreenshot')}
              style={{ width: '100%', borderRadius: 8 }}
            />
          ) : null}
        </Modal>
      </UiCard>

      <UiCard className="org-robots-panel">
        <Flex align="flex-start" justify="space-between" gap={12} wrap>
          <div>
            <Typography.Title level={2}>{t('ui.runtime.orgRobotsPanel.robot')}</Typography.Title>
            <Typography.Paragraph type="secondary">
              {t('ui.runtime.orgRobotsPanel.manageRobotGroupMembersOnlineStatusAndExecutable')}
            </Typography.Paragraph>
          </div>
          <Tag color="blue">{t('ui.runtime.orgRobotsPanel.unattendedBasics')}</Tag>
        </Flex>

        {error ? <Alert type="error" showIcon title={error} /> : null}

        <Typography.Title level={3} className="panel-block-title">
          {t('ui.runtime.orgRobotsPanel.robotGroupsTitle')}
        </Typography.Title>
        <Form layout="vertical">
          <div className="robot-group-form">
            <Form.Item required label={t('ui.runtime.orgRobotsPanel.robotGroupName')}>
              <UiInput
                value={groupName}
                onChange={(event) => setGroupName(event.target.value)}
                placeholder={t('ui.runtime.orgRobotsPanel.robotGroupName')}
                aria-label={t('ui.runtime.orgRobotsPanel.robotGroupName')}
              />
            </Form.Item>
            <div className="robot-form-actions">
              <UiButton type="button" className="secondary" onClick={() => void createGroup()}>
                {t('ui.runtime.orgRobotsPanel.createANewRobotGroup')}
              </UiButton>
            </div>
          </div>
        </Form>

        <Typography.Title level={3} className="panel-block-title">
          {t('ui.runtime.orgRobotsPanel.registerRobotTitle')}
        </Typography.Title>
        <Form layout="vertical">
          <div className="robot-register-grid">
            <Form.Item required label={t('ui.runtime.orgRobotsPanel.robotName')}>
              <UiInput
                value={robotName}
                onChange={(event) => setRobotName(event.target.value)}
                placeholder={t('ui.runtime.orgRobotsPanel.robotName')}
                aria-label={t('ui.runtime.orgRobotsPanel.robotName')}
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.orgRobotsPanel.bindDeviceOptional')}>
              <Select
                value={robotDeviceId || undefined}
                onChange={setRobotDeviceId}
                placeholder={t('ui.runtime.orgRobotsPanel.bindDeviceOptional')}
                allowClear
                options={devices.map((device) => ({
                  value: device.id,
                  label: `${device.name}（${device.status}）`,
                }))}
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.orgRobotsPanel.robotGroupOptional')}>
              <Select
                value={robotGroupId || undefined}
                onChange={setRobotGroupId}
                placeholder={t('ui.runtime.orgRobotsPanel.robotGroupOptional')}
                allowClear
                options={groups.map((group) => ({ value: group.id, label: group.name }))}
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.orgRobotsPanel.ability')}>
              <UiInput
                value={robotCapabilities}
                onChange={(event) => setRobotCapabilities(event.target.value)}
                placeholder={t('ui.runtime.orgRobotsPanel.competenciesSeparatedByCommas')}
                aria-label={t('ui.runtime.orgRobotsPanel.robotCapabilities')}
              />
            </Form.Item>
          </div>
          <div className="robot-form-actions">
            <UiButton type="button" className="primary" onClick={() => void createRobot()}>
              {t('ui.runtime.orgRobotsPanel.registerRobot')}
            </UiButton>
          </div>
        </Form>

        <Typography.Title level={3} className="panel-block-title">
          {t('ui.runtime.orgRobotsPanel.robotListTitle')}
        </Typography.Title>
        {robots.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t('ui.runtime.orgRobotsPanel.thereIsNoRobotYetPleaseRegisterOne')}
          />
        ) : (
          <Table<OrgRobot>
            size="small"
            rowKey="id"
            loading={loading}
            pagination={false}
            scroll={{ x: 1040 }}
            dataSource={robots}
            columns={[
              { title: t('ui.runtime.orgRobotsPanel.name'), dataIndex: 'name' },
              {
                title: t('ui.runtime.orgRobotsPanel.status'),
                dataIndex: 'status',
                width: 100,
                render: (value: OrgRobot['status']) => (
                  <Tag color={robotStatusColor(value)}>{robotStatusLabel(value)}</Tag>
                ),
              },
              {
                title: t('ui.runtime.orgRobotsPanel.robotGroup'),
                dataIndex: 'groupId',
                width: 150,
                render: (value: string | null) => (value && groupNameById.get(value)) || '—',
              },
              {
                title: t('ui.runtime.orgRobotsPanel.ability'),
                dataIndex: 'capabilities',
                render: (value: string[]) =>
                  value.length ? value.map((item) => <Tag key={item}>{item}</Tag>) : '—',
              },
              {
                title: t('ui.runtime.orgRobotsPanel.version'),
                dataIndex: 'version',
                width: 110,
                render: (value: string) => value || '—',
              },
              {
                title: t('ui.runtime.orgRobotsPanel.lastHeartbeat'),
                dataIndex: 'lastHeartbeatAt',
                width: 170,
                render: (value: string | null) =>
                  value ? new Date(value).toLocaleString('zh-CN') : '—',
              },
              {
                title: t('ui.runtime.orgRobotsPanel.operation'),
                width: 420,
                render: (_value, robot) => (
                  <Space size={6} wrap={false}>
                    <UiButton
                      type="button"
                      className="secondary small"
                      onClick={() => void heartbeat(robot)}
                    >
                      {t('ui.runtime.orgRobotsPanel.heartbeat')}
                    </UiButton>
                    <UiButton
                      type="button"
                      className="secondary small"
                      onClick={() => void setStatus(robot, 'online')}
                    >
                      {t('ui.runtime.orgRobotsPanel.goOnline')}
                    </UiButton>
                    <UiButton
                      type="button"
                      className="secondary small"
                      onClick={() => void setStatus(robot, 'offline')}
                    >
                      {t('ui.runtime.orgRobotsPanel.offline')}
                    </UiButton>
                    <UiButton
                      type="button"
                      className="secondary small"
                      onClick={() => void setDraining(robot, !robot.draining)}
                    >
                      {robot.draining
                        ? t('ui.runtime.orgRobotsPanel.cancelDrain')
                        : t('ui.runtime.orgRobotsPanel.drain')}
                    </UiButton>
                    <UiButton
                      type="button"
                      className="danger small"
                      onClick={() => void setStatus(robot, 'disabled')}
                    >
                      {t('ui.runtime.orgRobotsPanel.disable')}
                    </UiButton>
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
