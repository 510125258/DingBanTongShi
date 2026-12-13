import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification';

import type { Schedule } from '@dingbantongshi/local-scheduler';
import { validateWorkflow, type Workflow } from '@dingbantongshi/workflow-schema';

import {
  claimDeviceQueueItem,
  completeDeviceQueueItem,
  fetchActiveOrgRelease,
  fetchCloudStatus,
  heartbeatSelfRobot,
  loadCloudSession,
  registerSelfRobot,
} from '../cloud/cloudClient';
import { reportClientLaunch, syncCrashReports } from '../cloud/crashReporter';
import {
  browserProfileConfig,
  dueProfileChecks,
  interpretLoginCheck,
  loadBrowserProfiles,
  loadProfileCheckSettings,
  loginCheckWorkflow,
  markProfileChecked,
} from '../browserProfiles';
import { loadFailureAlertConfig, notifyFailure } from '../failureAlert';
import { chooseRelease } from './releaseExecution';
import {
  loadUnattendedConfig,
  saveUnattendedConfig,
  UNATTENDED_CONFIG_EVENT,
  type UnattendedConfig,
} from '../config';

import {
  activeEmailWatches,
  activeFileWatches,
  activeHotkeyAccelerators,
  activeWebhooks,
  addImportedTask,
  applyMissedRunPolicy,
  addNotification,
  attachDiagnostic,
  completeRun,
  createInitialState,
  enqueueDueTasks,
  enqueueTaskCompleteDependents,
  enqueueTask,
  makeRunId,
  markAllNotificationsRead,
  matchEmailTasks,
  matchFileWatchTasks,
  matchHotkeyTasks,
  matchWebhookTasks,
  markNotificationRead,
  markSummariesSynced,
  mergeServiceScheduleState,
  pendingSummaryCount,
  removeTask,
  replaySnapshot as replaySnapshotState,
  resumeInterruptedRuns,
  resumeRunFromFailedStep,
  setRunCheckpoint,
  retryRun as retryRunState,
  setOffline as setOfflineState,
  setTaskEnabled,
  setTaskFolder,
  setParallelLimit as setParallelLimitState,
  setTaskBrowserProfile as setTaskBrowserProfileState,
  setTaskCompensationWorkflow as setTaskCompensationWorkflowState,
  setTaskMobileDevices as setTaskMobileDevicesState,
  setTaskReleaseEnvironment as setTaskReleaseEnvironmentState,
  setTaskPriority,
  setTaskTags,
  skipFailedStep,
  startNext,
  startupTasks,
  stopAfterRun,
  unreadCount,
  updateTaskSchedule,
  upsertTaskFromDraft,
  type AppNotification,
  type EmailTriggerError,
  type EmailTriggerPayload,
  type ExecutionResult,
  type FileTriggerPayload,
  type HumanConfirmation,
  type LocalRun,
  type LocalTask,
  type QueueItem,
  type RuntimeState,
  type WebhookTriggerPayload,
} from './model';
import { businessFailureMessage } from './failureMessage';
import { buildServiceConfig } from './serviceConfig';
import { loadRuntimeState, saveRuntimeState } from './storage';
import { migrationPlan, recordMigrationPlan } from './migrationAudit';
import { t } from '../i18n';

interface LiveProgress {
  workflowId: string;
  nodeId: string;
  title?: string;
  status: 'running' | 'success' | 'failed' | 'skipped';
  variables?: Record<string, unknown>;
}

export interface UnattendedAgentStatus {
  enabled: boolean;
  phase: 'disabled' | 'connecting' | 'polling' | 'running' | 'error';
  queueId: string;
  robotId: string | null;
  lastError: string | null;
  lastPollAt: string | null;
  processed: number;
  currentItem: { id: string; reference: string | null } | null;
}

interface RuntimeApi {
  state: RuntimeState;
  unattendedConfig: UnattendedConfig;
  unattended: UnattendedAgentStatus;
  updateUnattendedConfig: (patch: Partial<UnattendedConfig>) => void;
  tasks: LocalTask[];
  runs: LocalRun[];
  queue: QueueItem[];
  running: QueueItem[];
  notifications: AppNotification[];
  unread: number;
  pendingSummaries: number;
  pausedRun: LocalRun | null;
  liveProgress: Record<string, LiveProgress>;
  offline: boolean;
  humanConfirmation: HumanConfirmation | null;
  answerHumanConfirmation: (approved: boolean, value?: string) => void;
  openScreenshot: (path: string) => void;
  loadScreenshot: (path: string) => Promise<string>;
  publishTask: (options: {
    draftId: string;
    name: string;
    workflow: Workflow;
    schedule?: Schedule;
  }) => void;
  importTask: (options: {
    name: string;
    workflow: Workflow;
    workflowLibrary?: Record<string, Workflow>;
  }) => void;
  runTask: (taskId: string, inputs?: Record<string, unknown>) => void;
  changeSchedule: (
    taskId: string,
    schedule: Schedule,
    inputs?: Record<string, unknown>,
    missedRunPolicy?: 'run' | 'skip',
  ) => void;
  toggleTask: (taskId: string, enabled: boolean) => void;
  setTaskTags: (taskId: string, tags: string[]) => void;
  setTaskFolder: (taskId: string, folder: string) => void;
  setTaskPriority: (taskId: string, priority: number) => void;
  setTaskBrowserProfile: (taskId: string, profile: string) => void;
  setTaskCompensationWorkflow: (taskId: string, workflowId: string) => void;
  setTaskMobileDevices: (taskId: string, devices: string[]) => void;
  setTaskReleaseEnvironment: (
    taskId: string,
    environment: 'dev' | 'test' | 'prod' | undefined,
  ) => void;
  setParallelLimit: (limit: number) => void;
  deleteTask: (taskId: string) => void;
  migrateTasks: (taskIds: string[]) => { migrated: number; blocked: number };
  retry: (runId: string) => void;
  resumeFromFailedStep: (runId: string) => void;
  replaySnapshot: (runId: string) => void;
  continueTask: (runId: string) => void;
  skipStep: (runId: string) => void;
  stopTask: (runId: string) => void;
  cancelRun: (runId: string) => void;
  cancelUnattended: () => void;
  submitDiagnostic: (runId: string) => void;
  readNotification: (noticeId: string) => void;
  readAllNotifications: () => void;
  markSummariesSynced: () => void;
  setOffline: (offline: boolean) => void;
}

const RuntimeContext = createContext<RuntimeApi | null>(null);

async function notifyDesktop(title: string, body: string): Promise<void> {
  try {
    let granted = await isPermissionGranted();
    if (!granted) {
      granted = (await requestPermission()) === 'granted';
    }
    if (granted) {
      sendNotification({ title, body });
    }
  } catch {
    // Desktop notifications are best-effort; in-app notifications still work.
  }
}

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function finishRun(state: RuntimeState, run: Parameters<typeof completeRun>[1]): RuntimeState {
  const completed = completeRun(state, run);
  return enqueueTaskCompleteDependents(
    completed,
    run.taskId,
    run.status === 'success' ? 'success' : 'failed',
  );
}

function failureResult(cause: unknown): ExecutionResult {
  const message = String(cause);
  return {
    status: 'failed',
    durationMs: 0,
    steps: [],
    error: {
      code: 'UNKNOWN',
      businessMessage: businessFailureMessage(message),
      message,
    },
  };
}

export function RuntimeProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<RuntimeState>(() =>
    resumeInterruptedRuns(applyMissedRunPolicy(loadRuntimeState())),
  );
  const [humanConfirmation, setHumanConfirmation] = useState<HumanConfirmation | null>(null);
  const [liveProgress, setLiveProgress] = useState<Record<string, LiveProgress>>({});
  const [unattendedConfig, setUnattendedConfig] = useState<UnattendedConfig>(() =>
    loadUnattendedConfig(),
  );
  const [unattended, setUnattended] = useState<UnattendedAgentStatus>(() => ({
    enabled: false,
    phase: 'disabled',
    queueId: '',
    robotId: null,
    lastError: null,
    lastPollAt: null,
    processed: 0,
    currentItem: null,
  }));
  const startupScheduled = useRef(false);
  const runningRef = useRef<QueueItem[]>(state.running);
  const stateRef = useRef(state);
  runningRef.current = state.running;
  stateRef.current = state;
  const unattendedBusyRef = useRef(false);
  const cancelRequestedRunsRef = useRef(new Set<string>());
  const executingRef = useRef(new Set<string>());
  const mountedRef = useRef(true);
  const unattendedRunIdRef = useRef<string | null>(null);
  const unattendedCancelRequestedRef = useRef(false);
  const humanNoticeRef = useRef<string | null>(null);
  const [serviceScheduleReady, setServiceScheduleReady] = useState(
    () => !(isTauriRuntime() && loadUnattendedConfig().mode === 'service'),
  );
  const serviceTaskSignature = JSON.stringify(
    state.tasks.map((task) => ({
      id: task.id,
      name: task.name,
      enabled: task.enabled,
      workflowId: task.workflow.workflowId,
      schedule: task.schedule,
      scheduleInputs: task.scheduleInputs,
      missedRunPolicy: task.missedRunPolicy,
      nextRunAt: task.nextRunAt,
      lastRunAt: task.lastRunAt,
      priority: task.priority,
    })),
  );
  const hotkeyAccelerators = activeHotkeyAccelerators(state.tasks);
  const hotkeySignature = hotkeyAccelerators.join('|');
  const fileWatchSignature = JSON.stringify(activeFileWatches(state.tasks));
  const webhookSignature = JSON.stringify(activeWebhooks(state.tasks));
  const emailSignature = JSON.stringify(activeEmailWatches(state.tasks));

  useEffect(() => {
    saveRuntimeState(state);
  }, [state]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const sync = (event: Event): void => {
      const detail = (event as CustomEvent<UnattendedConfig>).detail;
      if (detail) {
        setUnattendedConfig(detail);
      }
    };
    window.addEventListener(UNATTENDED_CONFIG_EVENT, sync);
    return () => window.removeEventListener(UNATTENDED_CONFIG_EVENT, sync);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const intervalMs = Math.max(3, unattendedConfig.intervalSeconds) * 1000;

    if (unattendedConfig.mode !== 'app' || !unattendedConfig.enabled || !unattendedConfig.queueId) {
      setUnattended((current) => ({
        ...current,
        enabled: false,
        phase: 'disabled',
        currentItem: null,
      }));
      return;
    }

    setUnattended((current) => ({
      ...current,
      enabled: true,
      phase: 'connecting',
      queueId: unattendedConfig.queueId,
      lastError: null,
    }));

    const scheduleNext = (): void => {
      if (cancelled) {
        return;
      }
      timer = window.setTimeout(() => void tick(), intervalMs);
    };

    const tick = async (): Promise<void> => {
      if (cancelled || unattendedBusyRef.current) {
        return;
      }
      const session = loadCloudSession();
      if (!session) {
        setUnattended((current) => ({
          ...current,
          phase: 'error',
          lastError: t('ui.runtime.runtimeContext.theUnattendedAgentCannotClaimTheQueueWithout'),
        }));
        scheduleNext();
        return;
      }
      if (runningRef.current.length > 0) {
        setUnattended((current) => ({
          ...current,
          phase: 'polling',
          lastError: t('ui.runtime.runtimeContext.aTaskIsCurrentlyRunningOnTheLocal'),
          lastPollAt: new Date().toISOString(),
        }));
        scheduleNext();
        return;
      }

      unattendedBusyRef.current = true;
      try {
        setUnattended((current) => ({
          ...current,
          phase: 'connecting',
          lastPollAt: new Date().toISOString(),
          lastError: null,
        }));
        const robot = await registerSelfRobot(session, {
          name: t('ui.runtime.runtimeContext.dingbantongshiUnattended'),
          capabilities: ['browser', 'desktop', 'data', 'file', 'ocr'],
          ...(unattendedConfig.robotGroupId ? { groupId: unattendedConfig.robotGroupId } : {}),
        });
        if (cancelled) {
          return;
        }
        setUnattended((current) => ({ ...current, robotId: robot.id }));
        const item = await claimDeviceQueueItem(session, unattendedConfig.queueId, robot.id);
        if (!item) {
          setUnattended((current) => ({ ...current, phase: 'polling' }));
          return;
        }

        setUnattended((current) => ({
          ...current,
          phase: 'running',
          currentItem: { id: item.id, reference: item.reference },
        }));
        await heartbeatSelfRobot(session, robot.id, {
          status: 'busy',
          capabilities: robot.capabilities,
        });

        const startedAt = new Date().toISOString();
        const startedMs = Date.now();
        const runId = makeRunId();
        let workflow: Workflow | undefined;
        let result: ExecutionResult;
        let taskName =
          item.reference || t('ui.runtime.runtimeContext.queueItem', { value: item.id.slice(-8) });
        let initialVariables: Record<string, unknown> | undefined;
        unattendedRunIdRef.current = runId;
        unattendedCancelRequestedRef.current = false;
        try {
          const payload = item.payload;
          const inlineWorkflow =
            payload.workflow ??
            (typeof payload.workflowJson === 'string'
              ? (JSON.parse(payload.workflowJson) as unknown)
              : undefined);
          if (
            inlineWorkflow &&
            typeof inlineWorkflow === 'object' &&
            Array.isArray((inlineWorkflow as Workflow).nodes)
          ) {
            workflow = inlineWorkflow as Workflow;
            taskName =
              typeof payload.taskName === 'string' && payload.taskName
                ? payload.taskName
                : workflow.name;
          } else {
            const taskId = typeof payload.taskId === 'string' ? payload.taskId : '';
            const workflowId = typeof payload.workflowId === 'string' ? payload.workflowId : '';
            const task = stateRef.current.tasks.find(
              (entry) =>
                (taskId && entry.id === taskId) ||
                (workflowId && entry.workflow.workflowId === workflowId),
            );
            if (!task) {
              throw new Error(t('ui.runtime.runtimeContext.theQueueItemHasNoInlineWorkflowAnd'));
            }
            workflow = task.workflow;
            taskName = task.name;
          }
          const library =
            (payload.workflowLibrary &&
            typeof payload.workflowLibrary === 'object' &&
            !Array.isArray(payload.workflowLibrary)
              ? (payload.workflowLibrary as Record<string, Workflow>)
              : undefined) ??
            Object.fromEntries(
              stateRef.current.tasks.map((task) => [task.workflow.workflowId, task.workflow]),
            );
          library[workflow.workflowId] = workflow;
          initialVariables =
            item.payload.variables && typeof item.payload.variables === 'object'
              ? (item.payload.variables as Record<string, unknown>)
              : item.payload.inputs && typeof item.payload.inputs === 'object'
                ? (item.payload.inputs as Record<string, unknown>)
                : undefined;
          const text = await invoke<string>('run_workflow', {
            workflowJson: JSON.stringify(workflow),
            workflowLibraryJson: JSON.stringify(library),
            keepBrowserOpen: true,
            clientRunId: runId,
            ...(initialVariables ? { initialVariablesJson: JSON.stringify(initialVariables) } : {}),
          });
          result = JSON.parse(text) as ExecutionResult;
        } catch (cause) {
          result = unattendedCancelRequestedRef.current
            ? {
                status: 'cancelled',
                durationMs: Date.now() - startedMs,
                steps: [],
                error: {
                  code: 'CANCELLED',
                  businessMessage: t('ui.runtime.runtimeContext.theUnattendedTaskHasBeenStopped'),
                  message: 'workflow cancelled by user',
                },
              }
            : failureResult(cause);
        } finally {
          unattendedRunIdRef.current = null;
          unattendedCancelRequestedRef.current = false;
        }

        if (cancelled) {
          return;
        }
        const durationMs = result.durationMs ?? Date.now() - startedMs;
        const finishedAt = new Date().toISOString();
        try {
          await completeDeviceQueueItem(session, item.id, {
            status:
              result.status === 'success'
                ? 'success'
                : result.status === 'cancelled'
                  ? 'cancelled'
                  : 'failed',
            result: {
              runId,
              status: result.status,
              durationMs,
              errorCode: result.error?.code ?? null,
            },
            error: result.error?.businessMessage ?? result.error?.message,
          });
        } catch (cause) {
          setUnattended((current) => ({
            ...current,
            phase: 'error',
            lastError: t('ui.runtime.runtimeContext.failedToReturnQueueResult', {
              value: String(cause),
            }),
          }));
        }

        setState((current) =>
          completeRun(current, {
            id: runId,
            taskId: `queue:${unattendedConfig.queueId}`,
            taskName,
            trigger: 'manual',
            status: result.status,
            startedAt,
            finishedAt,
            durationMs,
            steps: result.steps ?? [],
            error: result.error,
            compensation: result.compensation,
            workflowSnapshot: workflow,
            subflowSnapshots: result.subworkflows,
            variables: result.variables,
            ...(initialVariables ? { inputs: initialVariables } : {}),
          }),
        );
        await notifyDesktop(
          result.status === 'success'
            ? t('ui.runtime.runtimeContext.unattendedTaskCompleted')
            : result.status === 'cancelled'
              ? t('ui.runtime.runtimeContext.unattendedTaskStopped')
              : t('ui.runtime.runtimeContext.unattendedTaskFailed'),
          result.status === 'success'
            ? t('ui.runtime.runtimeContext.completed', { taskName: taskName })
            : result.status === 'cancelled'
              ? t('ui.runtime.runtimeContext.stoppedAsRequestedByTheUser', { taskName: taskName })
              : `${taskName}：${result.error?.businessMessage ?? t('ui.runtime.runtimeContext.pleaseCheckTheRunningRecords')}`,
        );
        setUnattended((current) => ({
          ...current,
          phase: 'polling',
          currentItem: null,
          lastError: null,
          processed: current.processed + 1,
        }));
      } catch (cause) {
        setUnattended((current) => ({
          ...current,
          phase: 'error',
          lastError: String(cause),
          currentItem: null,
        }));
      } finally {
        unattendedBusyRef.current = false;
        scheduleNext();
      }
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer) {
        window.clearTimeout(timer);
      }
      unattendedBusyRef.current = false;
    };
  }, [
    unattendedConfig.mode,
    unattendedConfig.enabled,
    unattendedConfig.queueId,
    unattendedConfig.intervalSeconds,
  ]);

  useEffect(() => {
    if (!isTauriRuntime() || unattendedConfig.mode !== 'service') {
      setServiceScheduleReady(true);
      return;
    }
    let active = true;
    setServiceScheduleReady(false);
    void invoke<Record<string, unknown>>('unattended_service_schedule_state')
      .then((value) => {
        if (!active) {
          return;
        }
        const entries = Object.values(value ?? {})
          .filter(
            (entry): entry is Record<string, unknown> =>
              Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry),
          )
          .map((entry) => ({
            taskId: String(entry.taskId ?? ''),
            lastRunAt: typeof entry.lastRunAt === 'string' ? entry.lastRunAt : null,
            nextRunAt: typeof entry.nextRunAt === 'string' ? entry.nextRunAt : null,
          }))
          .filter((entry) => entry.taskId);
        if (entries.length > 0) {
          setState((current) => mergeServiceScheduleState(current, entries));
        }
      })
      .catch(() => {
        // Older runtimes may not expose schedule state; local scheduling still works.
      })
      .finally(() => {
        if (active) {
          setServiceScheduleReady(true);
        }
      });
    return () => {
      active = false;
    };
  }, [unattendedConfig.mode]);

  useEffect(() => {
    if (!isTauriRuntime() || unattendedConfig.mode !== 'service') {
      return;
    }
    const timer = window.setTimeout(() => {
      const session = loadCloudSession();
      if (!session) {
        return;
      }
      const config = buildServiceConfig(
        unattendedConfig,
        stateRef.current,
        loadFailureAlertConfig(),
      );
      void invoke('unattended_service_write_config', {
        configJson: JSON.stringify(config),
        sessionJson: JSON.stringify(session),
      }).catch(() => {
        // The service may not be installed yet; the manual sync button reports details.
      });
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [
    serviceTaskSignature,
    unattendedConfig.mode,
    unattendedConfig.enabled,
    unattendedConfig.queueId,
    unattendedConfig.robotGroupId,
    unattendedConfig.intervalSeconds,
  ]);

  useEffect(() => {
    if (startupScheduled.current) {
      return;
    }
    startupScheduled.current = true;
    for (const task of startupTasks(state.tasks)) {
      if (task.schedule.type !== 'startup') {
        continue;
      }
      const delayMs = Math.max(0, Math.min(3600, task.schedule.delaySeconds)) * 1000;
      window.setTimeout(() => {
        setState((current) => {
          const latest = current.tasks.find((item) => item.id === task.id);
          if (!latest?.enabled || latest.schedule.type !== 'startup') {
            return current;
          }
          return enqueueTask(current, task.id, 'startup');
        });
      }, delayMs);
    }
  }, []);

  useEffect(() => {
    void reportClientLaunch();
    void syncCrashReports();
  }, []);

  useEffect(() => {
    if (!serviceScheduleReady) {
      return;
    }
    const tick = () => setState((current) => enqueueDueTasks(current));
    tick();
    const timer = window.setInterval(tick, 15_000);
    return () => window.clearInterval(timer);
  }, [serviceScheduleReady]);

  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }
    const hotkeys = hotkeySignature ? hotkeySignature.split('|') : [];
    void invoke('set_global_hotkeys', { hotkeys }).catch((cause: unknown) => {
      setState((current) =>
        addNotification(
          current,
          'error',
          t('ui.runtime.runtimeContext.globalHotkeyRegistrationFailed'),
          t('ui.runtime.runtimeContext.hotkeyMayAlreadyBeInUseByAnother', { value: String(cause) }),
        ),
      );
    });
  }, [hotkeySignature]);

  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }
    const watches = JSON.parse(fileWatchSignature) as ReturnType<typeof activeFileWatches>;
    void invoke('set_file_watches', { watches }).catch((cause: unknown) => {
      setState((current) =>
        addNotification(
          current,
          'error',
          t('ui.runtime.runtimeContext.fileMonitoringSetupFailed'),
          String(cause),
        ),
      );
    });
  }, [fileWatchSignature]);

  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }
    const webhooks = JSON.parse(webhookSignature) as ReturnType<typeof activeWebhooks>;
    void invoke('set_webhooks', { webhooks }).catch((cause: unknown) => {
      setState((current) =>
        addNotification(
          current,
          'error',
          t('ui.runtime.runtimeContext.webhookStartupFailed'),
          t('ui.runtime.runtimeContext.portMayAlreadyBeInUse', { value: String(cause) }),
        ),
      );
    });
  }, [webhookSignature]);

  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }
    const watches = JSON.parse(emailSignature) as ReturnType<typeof activeEmailWatches>;
    void invoke('set_email_watches', { watches }).catch((cause: unknown) => {
      setState((current) =>
        addNotification(
          current,
          'error',
          t('ui.runtime.runtimeContext.emailMonitoringSetupFailed'),
          String(cause),
        ),
      );
    });
  }, [emailSignature]);

  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }
    let unlisten: (() => void) | undefined;
    void listen<string>('dingbantongshi-hotkey', (event) => {
      setState((current) => {
        let next = current;
        for (const task of matchHotkeyTasks(current.tasks, event.payload)) {
          next = enqueueTask(next, task.id, 'hotkey');
        }
        return next;
      });
    })
      .then((stop) => {
        unlisten = stop;
      })
      .catch(() => {
        // Hotkey listening is only available in the packaged desktop app.
      });
    return () => {
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }
    let unlisten: (() => void) | undefined;
    void listen<FileTriggerPayload>('dingbantongshi-file', (event) => {
      setState((current) => {
        let next = current;
        for (const task of matchFileWatchTasks(current.tasks, event.payload)) {
          next = enqueueTask(next, task.id, 'file');
        }
        return next;
      });
    })
      .then((stop) => {
        unlisten = stop;
      })
      .catch(() => {
        // File watching is only available in the packaged desktop app.
      });
    return () => {
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }
    let unlisten: (() => void) | undefined;
    void listen<WebhookTriggerPayload>('dingbantongshi-webhook', (event) => {
      setState((current) => {
        let next = current;
        for (const task of matchWebhookTasks(current.tasks, event.payload)) {
          next = enqueueTask(next, task.id, 'webhook');
        }
        return next;
      });
    })
      .then((stop) => {
        unlisten = stop;
      })
      .catch(() => {
        // Webhook listening is only available in the packaged desktop app.
      });
    return () => {
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }
    let unlisten: (() => void) | undefined;
    void listen<EmailTriggerPayload>('dingbantongshi-email', (event) => {
      setState((current) => {
        let next = current;
        const attachments = event.payload.attachments ?? [];
        const emailInputs = {
          emailFrom: event.payload.from,
          emailSubject: event.payload.subject,
          emailMessageId: event.payload.messageId ?? '',
          emailAttachments: attachments,
          emailAttachmentNames: attachments.map((attachment) => attachment.name),
          emailAttachmentPaths: attachments.flatMap((attachment) =>
            attachment.path ? [attachment.path] : [],
          ),
        };
        for (const task of matchEmailTasks(current.tasks, event.payload)) {
          next = enqueueTask(next, task.id, 'email', undefined, undefined, {
            ...(task.scheduleInputs ?? {}),
            ...emailInputs,
          });
        }
        return next;
      });
    })
      .then((stop) => {
        unlisten = stop;
      })
      .catch(() => {
        // Email listening is only available in the packaged desktop app.
      });
    return () => {
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }
    let unlisten: (() => void) | undefined;
    void listen<EmailTriggerError>('dingbantongshi-email-error', (event) => {
      setState((current) =>
        addNotification(
          current,
          'error',
          t('ui.runtime.runtimeContext.emailMonitoringFailed'),
          t('ui.runtime.runtimeContext.checkTheImapAccountOrNetwork', {
            message: event.payload.message,
          }),
        ),
      );
    })
      .then((stop) => {
        unlisten = stop;
      })
      .catch(() => {
        // Email listening is only available in the packaged desktop app.
      });
    return () => {
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }
    let cancelled = false;
    const run = async (): Promise<void> => {
      if (cancelled) return;
      const settings = loadProfileCheckSettings();
      if (!settings.enabled || stateRef.current.running.length > 0) return;
      const profiles = loadBrowserProfiles();
      for (const profile of dueProfileChecks(profiles, settings)) {
        if (cancelled) return;
        const workflow = loginCheckWorkflow(profile);
        if (!workflow) continue;
        try {
          const text = await invoke<string>('run_workflow', {
            workflowJson: JSON.stringify(workflow),
            workflowLibraryJson: '{}',
            keepBrowserOpen: false,
            browserProfile: profile.name,
            browserProfileConfig: JSON.stringify(profile),
          });
          if (cancelled) return;
          const result = interpretLoginCheck(text);
          markProfileChecked(loadProfileCheckSettings(), profile.name);
          if (result.status === 'expired') {
            const title = t('ui.runtime.runtimeContext.browserLoginExpired', {
              name: profile.name,
            });
            setState((current) => addNotification(current, 'error', title, result.message));
            void notifyDesktop(title, result.message);
          }
        } catch {
          // Retry on the next scheduled check.
        }
      }
    };
    const initial = window.setTimeout(() => void run(), 60_000);
    const timer = window.setInterval(() => void run(), 30 * 60_000);
    return () => {
      cancelled = true;
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    setLiveProgress((current) => {
      const activeIds = new Set(
        state.running.map((item) => item.runId).filter((runId): runId is string => Boolean(runId)),
      );
      const next = Object.fromEntries(
        Object.entries(current).filter(([runId]) => activeIds.has(runId)),
      );
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
  }, [state.running]);

  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }
    let unlisten: (() => void) | undefined;
    void listen<{
      type: string;
      workflowId?: string;
      nodeId?: string;
      title?: string;
      status?: 'running' | 'success' | 'failed' | 'skipped';
      variables?: Record<string, unknown>;
      runId?: string;
    }>('dingbantongshi-run-progress', (event) => {
      const progress = event.payload;
      const running = runningRef.current;
      const active = progress.runId
        ? running.find((item) => item.runId === progress.runId)
        : running.length === 1
          ? running[0]
          : undefined;
      if (
        !active?.workflow ||
        !progress.workflowId ||
        !progress.nodeId ||
        progress.workflowId !== active.workflow.workflowId
      ) {
        return;
      }
      const runId = active.runId;
      if (!runId) {
        return;
      }
      const workflowId = progress.workflowId;
      const nodeId = progress.nodeId;
      if (progress.type === 'step-start') {
        setState((current) => setRunCheckpoint(current, runId, nodeId, progress.variables));
      }
      setLiveProgress((current) => ({
        ...current,
        [runId]: {
          workflowId,
          nodeId,
          title: progress.title,
          status: progress.status ?? 'running',
          variables: progress.variables ?? current[runId]?.variables,
        },
      }));
    })
      .then((stop) => {
        unlisten = stop;
      })
      .catch(() => {
        // Progress events are only available in the packaged desktop app.
      });
    return () => {
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isTauriRuntime() || state.running.length === 0) {
      setHumanConfirmation(null);
      return;
    }
    let active = true;
    const poll = () => {
      void invoke<HumanConfirmation[]>('list_human_confirmations')
        .then((items) => {
          if (!active) return;
          const current = items[0] ?? null;
          setHumanConfirmation(current);
          if (current && humanNoticeRef.current !== current.id) {
            humanNoticeRef.current = current.id;
            const title = t('ui.runtime.humanConfirmationDialog.tasksAreWaitingForYou');
            setState((stateBefore) => addNotification(stateBefore, 'info', title, current.prompt));
            void notifyDesktop(title, current.prompt);
          }
          if (!current) {
            humanNoticeRef.current = null;
          }
        })
        .catch(() => {
          // Confirmation polling is best-effort; the run result surfaces failures.
        });
    };
    poll();
    const timer = window.setInterval(poll, 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [state.running]);

  useEffect(() => {
    setState((current) => startNext(current));
  }, [state.queue.length, state.running, state.pausedByRunId]);

  useEffect(() => {
    for (const item of state.running) {
      if (executingRef.current.has(item.id)) {
        continue;
      }
      executingRef.current.add(item.id);
      const startedAt = new Date().toISOString();
      const startedMs = Date.now();
      const runId = item.runId ?? makeRunId();
      void (async () => {
        const workflow = item.workflow;
        if (!workflow) {
          if (mountedRef.current) {
            setState((current) =>
              finishRun(current, {
                id: runId,
                taskId: item.taskId,
                taskName: item!.taskName,
                trigger: item!.trigger,
                status: 'failed',
                startedAt,
                finishedAt: new Date().toISOString(),
                durationMs: 0,
                steps: [],
                error: {
                  code: 'UNKNOWN',
                  businessMessage: t(
                    'ui.runtime.runtimeContext.theTaskContentIsMissingPleaseReEdit',
                  ),
                  message: 'missing workflow',
                },
              }),
            );
          }
          return;
        }

        let result: ExecutionResult | undefined;
        let releaseInfo:
          | {
              id: string;
              version: number;
              canary: boolean;
              environment: 'dev' | 'test' | 'prod';
            }
          | undefined;
        let effectiveWorkflow = workflow;
        const cloudSession = loadCloudSession();
        let licenseBlocked = false;

        if (cloudSession) {
          try {
            const cloudStatus = await fetchCloudStatus(cloudSession);
            if (!cloudStatus.executionAllowed) {
              licenseBlocked = true;
              result = {
                status: 'failed',
                durationMs: 0,
                steps: [],
                error: {
                  code: 'LICENSE_INVALID',
                  businessMessage: t(
                    'ui.runtime.runtimeContext.theCloudAuthorizationHasExpiredOrTheDevice',
                  ),
                  message: 'cloud execution not allowed',
                },
              };
            }
          } catch {
            // Offline: keep the locally cached license behavior and run.
          }

          if (!licenseBlocked && cloudSession.licenseToken && cloudSession.publicKeyRaw) {
            try {
              const signatureValid = await invoke<boolean>('verify_license', {
                token: cloudSession.licenseToken,
                publicKeyRaw: cloudSession.publicKeyRaw,
              });
              if (!signatureValid) {
                licenseBlocked = true;
                result = {
                  status: 'failed',
                  durationMs: 0,
                  steps: [],
                  error: {
                    code: 'LICENSE_INVALID',
                    businessMessage: t(
                      'ui.runtime.runtimeContext.licenseSignatureVerificationFailedAndExecutionHa',
                    ),
                    message: 'license signature invalid',
                  },
                };
              }
            } catch {
              // Browser preview or older client: server status remains the fallback.
            }
          }
        }

        if (!licenseBlocked) {
          try {
            if (item.releaseEnvironment) {
              if (!cloudSession) {
                throw new Error(
                  'This task is bound to a cloud release environment; connect the cloud session before running it.',
                );
              }
              const active = await fetchActiveOrgRelease(
                cloudSession,
                workflow.workflowId,
                item.releaseEnvironment,
              );
              const selected = chooseRelease(active, runId);
              if (!selected) {
                throw new Error(
                  `No deployed release is available for ${workflow.workflowId} in ${item.releaseEnvironment}.`,
                );
              }
              const canary = selected.canary;
              const plan = migrationPlan(selected.release.payload);
              if (plan.changed || plan.issues.length > 0) {
                recordMigrationPlan('release-run', plan, {
                  outcome: plan.issues.length > 0 ? 'blocked' : 'migrated',
                  workflowName: workflow.name,
                  workflowId: workflow.workflowId,
                });
              }
              const migration = plan;
              if (migration.issues.length > 0) {
                throw new Error(
                  `Deployed release ${selected.release.id} contains retired nodes: ${migration.issues
                    .slice(0, 3)
                    .map((issue) => issue.message)
                    .join('; ')}`,
                );
              }
              const validation = validateWorkflow(migration.workflow);
              if (!validation.valid) {
                throw new Error(
                  `Deployed release ${selected.release.id} is invalid: ${validation.issues
                    .slice(0, 3)
                    .map((issue) => issue.message)
                    .join('; ')}`,
                );
              }
              effectiveWorkflow = migration.workflow;
              releaseInfo = {
                id: selected.release.id,
                version: selected.release.version,
                canary,
                environment: item.releaseEnvironment,
              };
            }
            const ownerTask = stateRef.current.tasks.find((task) => task.id === item.taskId);
            if (ownerTask?.workflow.onFailure && !effectiveWorkflow.onFailure) {
              // A release snapshot may predate the task-level compensation setting;
              // keep the operator's current compensation choice for managed runs.
              effectiveWorkflow = {
                ...effectiveWorkflow,
                onFailure: ownerTask.workflow.onFailure,
              };
            }
            const library: Record<string, typeof workflow> = Object.fromEntries(
              stateRef.current.tasks.map((task) => [task.workflow.workflowId, task.workflow]),
            );
            Object.assign(library, item.workflowLibrary ?? {});
            Object.assign(library, ownerTask?.workflowLibrary ?? {});
            library[effectiveWorkflow.workflowId] = effectiveWorkflow;
            const text = await invoke<string>('run_workflow', {
              workflowJson: JSON.stringify(effectiveWorkflow),
              workflowLibraryJson: JSON.stringify(library),
              keepBrowserOpen: true,
              clientRunId: runId,
              mobileDevice: item.mobileDevice,
              browserProfile: item.browserProfile,
              browserProfileConfig: item.browserProfile
                ? JSON.stringify(browserProfileConfig(item.browserProfile))
                : undefined,
              ...(item.inputs && Object.keys(item.inputs).length > 0
                ? { initialVariablesJson: JSON.stringify(item.inputs) }
                : {}),
            });
            result = JSON.parse(text) as ExecutionResult;
          } catch (cause) {
            result = cancelRequestedRunsRef.current.has(runId)
              ? {
                  status: 'cancelled',
                  durationMs: Date.now() - startedMs,
                  steps: [],
                  error: {
                    code: 'CANCELLED',
                    businessMessage: t('ui.runtime.runtimeContext.theTaskHasBeenStopped'),
                    message: 'workflow cancelled by user',
                  },
                }
              : failureResult(cause);
          } finally {
            cancelRequestedRunsRef.current.delete(runId);
          }
        }

        if (!mountedRef.current) {
          return;
        }

        const finalResult = result ?? failureResult(new Error('workflow execution did not start'));

        setState((current) =>
          finishRun(current, {
            id: runId,
            taskId: item.taskId,
            taskName: item.taskName,
            trigger: item.trigger,
            mobileDevice: item.mobileDevice,
            status: finalResult.status,
            startedAt,
            finishedAt: new Date().toISOString(),
            durationMs: finalResult.durationMs ?? 0,
            steps: finalResult.steps ?? [],
            error: finalResult.error,
            compensation: finalResult.compensation,
            workflowSnapshot: effectiveWorkflow,
            releaseEnvironment: item.releaseEnvironment,
            ...(releaseInfo
              ? {
                  releaseId: releaseInfo.id,
                  releaseVersion: releaseInfo.version,
                  releaseCanary: releaseInfo.canary,
                }
              : {}),
            subflowSnapshots: finalResult.subworkflows,
            variables: finalResult.variables,
            ...(item.inputs && Object.keys(item.inputs).length > 0 ? { inputs: item.inputs } : {}),
          }),
        );

        const failed = finalResult.status === 'failed';
        const cancelled = finalResult.status === 'cancelled';
        void notifyDesktop(
          cancelled
            ? t('ui.runtime.runtimeContext.stopped', { taskName: item.taskName })
            : failed
              ? t('ui.runtime.runtimeContext.failedToRun', { taskName: item.taskName })
              : t('ui.runtime.runtimeContext.finishedRunning', { taskName: item.taskName }),
          cancelled
            ? t('ui.runtime.runtimeContext.theTaskHasBeenStoppedByUserRequest')
            : failed
              ? (finalResult.error?.businessMessage ??
                t('ui.runtime.runtimeContext.pleaseOpenDingBanTongShiToSeeHowToRecover'))
              : t('ui.runtime.runtimeContext.stepsSeconds', {
                  value: finalResult.steps?.length ?? 0,
                  value2: ((finalResult.durationMs ?? 0) / 1000).toFixed(1),
                }),
        );
        if (failed) {
          const failedStep = finalResult.steps?.find((step) => step.status === 'failed');
          void notifyFailure({
            taskName: item.taskName,
            runId: finalResult.runId?.toString(),
            errorCode: finalResult.error?.code,
            businessMessage: finalResult.error?.businessMessage,
            errorMessage: finalResult.error?.message,
            failedStep: failedStep?.title ?? failedStep?.nodeType,
            startedAt,
            durationMs: finalResult.durationMs,
            source: 'local',
          });
        }
      })().finally(() => executingRef.current.delete(item.id));
    }
  }, [state.running]);

  function updateUnattendedConfig(patch: Partial<UnattendedConfig>): void {
    const next = { ...unattendedConfig, ...patch };
    setUnattendedConfig(next);
    saveUnattendedConfig(next);
  }

  const api = useMemo<RuntimeApi>(() => {
    const pausedRun = state.runs.find((run) => run.id === state.pausedByRunId) ?? null;

    return {
      state,
      unattendedConfig,
      unattended,
      updateUnattendedConfig,
      tasks: state.tasks,
      runs: state.runs,
      queue: state.queue,
      running: state.running,
      notifications: state.notifications,
      unread: unreadCount(state),
      pendingSummaries: pendingSummaryCount(state),
      pausedRun,
      liveProgress,
      offline: state.offline,
      humanConfirmation,
      answerHumanConfirmation(approved, value) {
        const current = humanConfirmation;
        if (!current) {
          return;
        }
        setHumanConfirmation(null);
        void invoke('answer_human_confirmation', {
          id: current.id,
          approved,
          value: value ?? null,
        }).catch((cause: unknown) => {
          setState((currentState) =>
            addNotification(
              currentState,
              'error',
              t('ui.runtime.runtimeContext.manualConfirmationSubmissionFailed'),
              String(cause),
            ),
          );
        });
      },
      openScreenshot(path) {
        void invoke('open_screenshot', { path }).catch((cause: unknown) => {
          setState((currentState) =>
            addNotification(
              currentState,
              'error',
              t('ui.runtime.runtimeContext.failedToOpenScreenshot'),
              String(cause),
            ),
          );
        });
      },
      loadScreenshot(path) {
        return invoke<string>('read_screenshot', { path });
      },
      publishTask(options) {
        setState((current) => upsertTaskFromDraft(current, options));
      },
      importTask(options) {
        setState((current) => addImportedTask(current, options));
      },
      runTask(taskId, inputs) {
        setState((current) => enqueueTask(current, taskId, 'manual', undefined, undefined, inputs));
      },
      changeSchedule(taskId, schedule, inputs, missedRunPolicy) {
        setState((current) =>
          updateTaskSchedule(current, taskId, schedule, inputs, missedRunPolicy),
        );
      },
      toggleTask(taskId, enabled) {
        setState((current) => setTaskEnabled(current, taskId, enabled));
      },
      setTaskTags(taskId, tags) {
        setState((current) => setTaskTags(current, taskId, tags));
      },
      setTaskFolder(taskId, folder) {
        setState((current) => setTaskFolder(current, taskId, folder));
      },
      setTaskPriority(taskId, priority) {
        setState((current) => setTaskPriority(current, taskId, priority));
      },
      setTaskBrowserProfile(taskId, profile) {
        setState((current) => setTaskBrowserProfileState(current, taskId, profile));
      },
      setTaskCompensationWorkflow(taskId, workflowId) {
        setState((current) => setTaskCompensationWorkflowState(current, taskId, workflowId));
      },
      setTaskMobileDevices(taskId, devices) {
        setState((current) => setTaskMobileDevicesState(current, taskId, devices));
      },
      setTaskReleaseEnvironment(taskId, environment) {
        setState((current) => setTaskReleaseEnvironmentState(current, taskId, environment));
      },
      setParallelLimit(limit) {
        setState((current) => setParallelLimitState(current, limit));
      },
      deleteTask(taskId) {
        setState((current) => removeTask(current, taskId));
      },
      migrateTasks(taskIds) {
        const ids = new Set(taskIds);
        const pending = state.tasks
          .filter((task) => ids.has(task.id))
          .map((task) => ({
            task,
            plan: migrationPlan(task.workflow, task.workflowLibrary),
          }))
          .filter(({ plan }) => plan.changed || plan.issues.length > 0);
        const auto = new Map<string, ReturnType<typeof migrationPlan>>();
        let blocked = 0;
        for (const { task, plan } of pending) {
          if (plan.issues.length > 0) {
            blocked += 1;
            recordMigrationPlan('batch', plan, {
              outcome: 'blocked',
              workflowName: task.name,
              workflowId: task.workflow.workflowId,
            });
            continue;
          }
          if (plan.changed) {
            auto.set(task.id, plan);
            recordMigrationPlan('batch', plan, {
              outcome: 'migrated',
              workflowName: task.name,
              workflowId: task.workflow.workflowId,
            });
          }
        }
        if (auto.size > 0) {
          const migratedAt = new Date().toISOString();
          setState((current) => ({
            ...current,
            tasks: current.tasks.map((task) => {
              const plan = auto.get(task.id);
              return plan
                ? {
                    ...task,
                    workflow: plan.workflow,
                    workflowLibrary: plan.workflowLibrary,
                    migrationIssues: undefined,
                    updatedAt: migratedAt,
                  }
                : task;
            }),
          }));
        }
        return { migrated: auto.size, blocked };
      },
      retry(runId) {
        setState((current) => retryRunState(current, runId, 'retry'));
      },
      resumeFromFailedStep(runId) {
        setState((current) => resumeRunFromFailedStep(current, runId));
      },
      replaySnapshot(runId) {
        setState((current) => replaySnapshotState(current, runId));
      },
      continueTask(runId) {
        setState((current) => retryRunState(current, runId, 'continue'));
      },
      skipStep(runId) {
        setState((current) => skipFailedStep(current, runId));
      },
      stopTask(runId) {
        setState((current) => stopAfterRun(current, runId));
      },
      cancelRun(runId) {
        cancelRequestedRunsRef.current.add(runId);
        void invoke<boolean>('cancel_run', { clientRunId: runId })
          .then((cancelledRun) => {
            if (!cancelledRun) {
              cancelRequestedRunsRef.current.delete(runId);
              setState((current) =>
                addNotification(
                  current,
                  'info',
                  t('ui.runtime.runtimeContext.missionEnded'),
                  t('ui.runtime.runtimeContext.noTaskProcessStillRunningWasFound'),
                ),
              );
            }
          })
          .catch((cause: unknown) => {
            cancelRequestedRunsRef.current.delete(runId);
            setState((current) =>
              addNotification(
                current,
                'error',
                t('ui.runtime.runtimeContext.stopTaskFailed'),
                String(cause),
              ),
            );
          });
      },
      cancelUnattended() {
        const runId = unattendedRunIdRef.current;
        if (!runId) {
          return;
        }
        unattendedCancelRequestedRef.current = true;
        void invoke<boolean>('cancel_run', { clientRunId: runId })
          .then((cancelledRun) => {
            if (!cancelledRun) {
              unattendedCancelRequestedRef.current = false;
              setState((current) =>
                addNotification(
                  current,
                  'info',
                  t('ui.runtime.runtimeContext.missionEnded'),
                  t('ui.runtime.runtimeContext.noUnattendedTasksStillRunningWereFound'),
                ),
              );
            }
          })
          .catch((cause: unknown) => {
            unattendedCancelRequestedRef.current = false;
            setState((current) =>
              addNotification(
                current,
                'error',
                t('ui.runtime.runtimeContext.stopUnattendedTaskFailed'),
                String(cause),
              ),
            );
          });
      },
      submitDiagnostic(runId) {
        const run = state.runs.find((item) => item.id === runId);
        if (!run) {
          return;
        }
        void invoke<string>('write_diagnostic', {
          payload: JSON.stringify({ run, tasks: state.tasks }, null, 2),
        })
          .then((path) => {
            setState((current) => attachDiagnostic(current, runId, path));
          })
          .catch((cause: unknown) => {
            setState((current) =>
              addNotification(
                current,
                'error',
                t('ui.runtime.runtimeContext.diagnosticPackageGenerationFailed'),
                String(cause),
              ),
            );
          });
      },
      readNotification(noticeId) {
        setState((current) => markNotificationRead(current, noticeId));
      },
      readAllNotifications() {
        setState((current) => markAllNotificationsRead(current));
      },
      markSummariesSynced() {
        setState((current) => markSummariesSynced(current));
      },
      setOffline(offline) {
        setState((current) => setOfflineState(current, offline));
      },
    };
  }, [
    state,
    humanConfirmation,
    liveProgress,
    unattendedConfig,
    unattended,
    updateUnattendedConfig,
  ]);

  return <RuntimeContext.Provider value={api}>{children}</RuntimeContext.Provider>;
}

export function useRuntime(): RuntimeApi {
  const context = useContext(RuntimeContext);
  if (!context) {
    throw new Error('useRuntime must be used inside RuntimeProvider');
  }
  return context;
}

export { createInitialState };
