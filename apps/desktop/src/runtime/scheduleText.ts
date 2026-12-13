import type { FileWatchEvent, Schedule } from '@dingbantongshi/local-scheduler';

import { i18n, t, tData } from '../i18n';

const WEEKDAY_KEYS = [
  'schedule.weekday.monday',
  'schedule.weekday.tuesday',
  'schedule.weekday.wednesday',
  'schedule.weekday.thursday',
  'schedule.weekday.friday',
  'schedule.weekday.saturday',
  'schedule.weekday.sunday',
] as const;

const FILE_EVENT_KEYS: Record<FileWatchEvent, string> = {
  appeared: 'schedule.fileEvent.appeared',
  changed: 'schedule.fileEvent.changed',
  deleted: 'schedule.fileEvent.deleted',
};

export function weekdayLabel(index: number): string {
  const safe = Math.min(7, Math.max(1, index)) - 1;
  return t(WEEKDAY_KEYS[safe] ?? WEEKDAY_KEYS[0]);
}

export function scheduleText(schedule: Schedule): string {
  switch (schedule.type) {
    case 'manual':
      return t('schedule.manual');
    case 'hotkey':
      return t('schedule.hotkey', { accelerator: schedule.accelerator });
    case 'fileWatch':
      return t('schedule.fileWatch', {
        event: tData(FILE_EVENT_KEYS[schedule.event] ?? 'schedule.fileEvent.changed'),
        path: schedule.path,
      });
    case 'webhook':
      return `Webhook ${schedule.method} 127.0.0.1:${schedule.port}${schedule.path}`;
    case 'email':
      return t('schedule.email', {
        host: schedule.host,
        mailbox: schedule.mailbox || 'INBOX',
        username: schedule.username,
      });
    case 'taskComplete':
      return t('schedule.taskComplete', {
        name: schedule.taskName || schedule.taskId,
        outcome: tData(`schedule.outcome.${schedule.on}`),
      });
    case 'startup':
      return schedule.delaySeconds > 0
        ? t('schedule.startupDelay', { seconds: schedule.delaySeconds })
        : t('schedule.startup');
    case 'daily':
      return t('schedule.daily', { time: schedule.time });
    case 'weekly': {
      const weekday = Math.min(7, Math.max(1, schedule.weekday)) - 1;
      return t('schedule.weekly', {
        weekday: t(WEEKDAY_KEYS[weekday] ?? WEEKDAY_KEYS[0]),
        time: schedule.time,
      });
    }
    case 'monthly':
      return t('schedule.monthly', { day: schedule.day, time: schedule.time });
    case 'interval':
      return t('schedule.interval', { count: schedule.everyMinutes });
    case 'cron':
      return `Cron ${schedule.expression}`;
  }
}

export function nextRunText(value: string | null | undefined): string {
  if (!value) {
    return t('schedule.notScheduled');
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return t('schedule.notScheduled');
  }
  return date.toLocaleString(i18n.resolvedLanguage ?? 'zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
