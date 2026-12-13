import { invoke } from '@tauri-apps/api/core';
import { t } from './i18n';

const STORAGE_KEY = 'dingbantongshi.failure-alert.v1';
export const FAILURE_ALERT_EVENT = 'dingbantongshi:failure-alert-changed';

export type AlertProvider = 'wecom' | 'dingtalk' | 'feishu' | 'generic';

export interface FailureAlertConfig {
  enabled: boolean;
  provider: AlertProvider;
  webhookUrl: string;
  cooldownMinutes: number;
}

export interface FailureAlertData {
  taskName: string;
  runId?: string;
  errorCode?: string;
  businessMessage?: string;
  errorMessage?: string;
  failedStep?: string;
  startedAt?: string;
  durationMs?: number;
  source?: 'local' | 'service';
  queueId?: string;
  itemId?: string;
}

export interface FailureAlertResult {
  ok: boolean;
  status: number;
  message: string;
}

const DEFAULTS: FailureAlertConfig = {
  enabled: false,
  provider: 'wecom',
  webhookUrl: '',
  cooldownMinutes: 5,
};

const lastSent = new Map<string, number>();

export function loadFailureAlertConfig(): FailureAlertConfig {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? '{}',
    ) as Partial<FailureAlertConfig>;
    return {
      enabled: parsed.enabled === true,
      provider:
        parsed.provider === 'dingtalk' ||
        parsed.provider === 'feishu' ||
        parsed.provider === 'generic'
          ? parsed.provider
          : 'wecom',
      webhookUrl: typeof parsed.webhookUrl === 'string' ? parsed.webhookUrl : '',
      cooldownMinutes:
        typeof parsed.cooldownMinutes === 'number'
          ? Math.max(0, Math.min(1440, parsed.cooldownMinutes))
          : DEFAULTS.cooldownMinutes,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveFailureAlertConfig(config: FailureAlertConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Alert configuration is best-effort.
  }
  window.dispatchEvent(new CustomEvent(FAILURE_ALERT_EVENT, { detail: config }));
}

export function buildAlertMessage(data: FailureAlertData): string {
  const lines = [
    t('ui.failureAlertTs.dingbantongshiTaskFailed'),
    t('ui.failureAlertTs.task', { taskName: data.taskName }),
  ];
  if (data.errorCode) {
    lines.push(t('ui.failureAlertTs.errorCode', { errorCode: data.errorCode }));
  }
  if (data.businessMessage) {
    lines.push(t('ui.failureAlertTs.error', { businessMessage: data.businessMessage }));
  } else if (data.errorMessage) {
    lines.push(t('ui.failureAlertTs.error2', { errorMessage: data.errorMessage }));
  }
  if (data.failedStep) {
    lines.push(t('ui.failureAlertTs.failedStep', { failedStep: data.failedStep }));
  }
  if (data.startedAt) {
    lines.push(
      t('ui.failureAlertTs.startTime', { value: new Date(data.startedAt).toLocaleString('zh-CN') }),
    );
  }
  if (typeof data.durationMs === 'number') {
    lines.push(
      t('ui.failureAlertTs.elapsedTimeSeconds', { value: (data.durationMs / 1000).toFixed(1) }),
    );
  }
  if (data.runId) {
    lines.push(t('ui.failureAlertTs.run', { runId: data.runId }));
  }
  if (data.itemId) {
    lines.push(t('ui.failureAlertTs.queueItem', { itemId: data.itemId }));
  }
  lines.push(
    t('ui.failureAlertTs.source', {
      value:
        data.source === 'service'
          ? t('ui.failureAlertTs.windowsServices')
          : t('ui.failureAlertTs.localClient'),
    }),
  );
  return lines.join('\n');
}

export function alertThrottleKey(data: FailureAlertData): string {
  return `${data.source ?? 'local'}:${data.taskName}:${data.errorCode ?? 'UNKNOWN'}`;
}

export function shouldSendAlert(key: string, cooldownMinutes: number, now = Date.now()): boolean {
  const last = lastSent.get(key);
  if (last !== undefined && now - last < Math.max(0, cooldownMinutes) * 60_000) {
    return false;
  }
  lastSent.set(key, now);
  return true;
}

export function resetAlertThrottle(): void {
  lastSent.clear();
}

export async function notifyFailure(
  data: FailureAlertData,
  options: { force?: boolean } = {},
): Promise<{ sent: boolean; error?: string }> {
  const config = loadFailureAlertConfig();
  if (!config.enabled || !config.webhookUrl.trim()) {
    return { sent: false };
  }
  const key = alertThrottleKey(data);
  if (!options.force && !shouldSendAlert(key, config.cooldownMinutes)) {
    return { sent: false };
  }
  const message = buildAlertMessage(data);
  try {
    await invoke<FailureAlertResult>('send_failure_alert', {
      url: config.webhookUrl,
      provider: config.provider,
      title: t('ui.failureAlertTs.dingbantongshiTaskFailed2', { taskName: data.taskName }),
      message,
      details: data,
    });
    return { sent: true };
  } catch (cause) {
    return { sent: false, error: String(cause) };
  }
}
