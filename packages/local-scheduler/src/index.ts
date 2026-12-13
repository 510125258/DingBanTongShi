export type FileWatchEvent = 'appeared' | 'changed' | 'deleted';
export type WebhookMethod = 'POST' | 'GET';
export type TaskCompleteOn = 'success' | 'failure' | 'any';

export interface ScheduleConstraints {
  /** Local dates (YYYY-MM-DD) on which the task should not run. */
  holidays?: string[];
  /** Daily maintenance window in local HH:mm; tasks inside it are skipped. */
  maintenanceStart?: string;
  maintenanceEnd?: string;
}

export type Schedule =
  | { type: 'manual' }
  | { type: 'hotkey'; accelerator: string }
  | { type: 'fileWatch'; path: string; event: FileWatchEvent }
  | {
      type: 'webhook';
      port: number;
      path: string;
      method: WebhookMethod;
      secret?: string;
    }
  | {
      type: 'email';
      host: string;
      port: number;
      username: string;
      password?: string;
      secretName?: string;
      mailbox: string;
      fromContains?: string;
      subjectContains?: string;
      attachmentContains?: string;
      attachmentExtension?: string;
      attachmentDir?: string;
    }
  | {
      type: 'taskComplete';
      taskId: string;
      taskName?: string;
      on: TaskCompleteOn;
    }
  | { type: 'startup'; delaySeconds: number }
  | ({ type: 'daily'; time: string } & ScheduleConstraints)
  | ({ type: 'weekly'; weekday: number; time: string } & ScheduleConstraints)
  | ({ type: 'monthly'; day: number; time: string } & ScheduleConstraints)
  | ({ type: 'interval'; everyMinutes: number } & ScheduleConstraints)
  | ({ type: 'cron'; expression: string } & ScheduleConstraints);

export interface ScheduledTaskLike {
  schedule: Schedule;
  enabled?: boolean;
  nextRunAt?: string | null;
}

export const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

export const FILE_EVENT_LABELS: Record<FileWatchEvent, string> = {
  appeared: '文件出现',
  changed: '文件变化',
  deleted: '文件删除',
};

const NAMED_KEYS: Record<string, string> = {
  space: 'Space',
  enter: 'Enter',
  tab: 'Tab',
  esc: 'Esc',
  escape: 'Esc',
  delete: 'Delete',
  backspace: 'Backspace',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
};

function normalizeHotkeyKey(value: string): string | null {
  const lower = value.toLowerCase();
  if (/^f(?:[1-9]|1\d|2[0-4])$/.test(lower)) {
    return lower.toUpperCase();
  }
  if (/^[a-z0-9]$/.test(lower)) {
    return lower.toUpperCase();
  }
  return NAMED_KEYS[lower] ?? null;
}

/**
 * Normalize a human-entered global hotkey to the syntax used by the Tauri
 * global-shortcut plugin, e.g. `ctrl+alt+f1` -> `Ctrl+Alt+F1`.
 */
export function normalizeHotkey(value: string): string | null {
  const parts = value
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) {
    return null;
  }

  let ctrl = false;
  let alt = false;
  let shift = false;
  let key: string | null = null;

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === 'ctrl' || lower === 'control') {
      ctrl = true;
    } else if (lower === 'alt') {
      alt = true;
    } else if (lower === 'shift') {
      shift = true;
    } else if (key === null) {
      key = normalizeHotkeyKey(part);
      if (!key) {
        return null;
      }
    } else {
      return null;
    }
  }

  if (!(ctrl || alt || shift) || !key) {
    return null;
  }

  return [ctrl ? 'Ctrl' : '', alt ? 'Alt' : '', shift ? 'Shift' : '', key]
    .filter(Boolean)
    .join('+');
}

export function isHotkeyValid(value: string): boolean {
  return normalizeHotkey(value) !== null;
}

export function normalizeWebhookPath(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200 || /\s/.test(trimmed)) {
    return null;
  }
  const withSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  if (withSlash.length > 1 && withSlash.endsWith('/')) {
    return withSlash.replace(/\/+$/, '') || '/';
  }
  return withSlash;
}

export function parseTime(time: string): { hours: number; minutes: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match) {
    return { hours: 9, minutes: 0 };
  }
  const hours = Math.min(23, Math.max(0, Number(match[1])));
  const minutes = Math.min(59, Math.max(0, Number(match[2])));
  return { hours, minutes };
}

function atTime(date: Date, time: string): Date {
  const { hours, minutes } = parseTime(time);
  const result = new Date(date);
  result.setHours(hours, minutes, 0, 0);
  return result;
}

function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function isoWeekday(date: Date): number {
  const day = date.getDay();
  return day === 0 ? 7 : day;
}

function dateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function clockMinutes(value: string | undefined): number | null {
  if (!value || !/^\d{1,2}:\d{2}$/.test(value.trim())) {
    return null;
  }
  const { hours, minutes } = parseTime(value);
  return hours * 60 + minutes;
}

function isHoliday(date: Date, schedule: ScheduleConstraints): boolean {
  const holidays = schedule.holidays ?? [];
  if (holidays.length === 0) return false;
  const key = dateKey(date);
  const monthDay = key.slice(5);
  return holidays.some((item) => {
    const normalized = item.trim();
    return (
      normalized === key ||
      normalized === monthDay ||
      (normalized.length > 5 && normalized.slice(5) === monthDay)
    );
  });
}

function isInMaintenance(date: Date, schedule: ScheduleConstraints): boolean {
  const start = clockMinutes(schedule.maintenanceStart);
  const end = clockMinutes(schedule.maintenanceEnd);
  if (start === null || end === null || start === end) return false;
  const minutes = date.getHours() * 60 + date.getMinutes();
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

function maintenanceEnd(date: Date, schedule: ScheduleConstraints): Date {
  const end = clockMinutes(schedule.maintenanceEnd);
  if (end === null) return date;
  const result = new Date(date);
  result.setHours(Math.floor(end / 60), end % 60, 0, 0);
  if (result.getTime() <= date.getTime()) {
    result.setDate(result.getDate() + 1);
  }
  return result;
}

function applyConstraints(
  schedule: ScheduleConstraints,
  candidate: Date,
  advance: (from: Date) => Date,
): Date {
  let next = candidate;
  for (let index = 0; index < 400; index += 1) {
    const holiday = isHoliday(next, schedule);
    const maintenance = isInMaintenance(next, schedule);
    if (!holiday && !maintenance) return next;
    next = maintenance ? maintenanceEnd(next, schedule) : advance(next);
  }
  return next;
}

function nextDaily(time: string, from: Date): Date {
  const candidate = atTime(from, time);
  return candidate.getTime() > from.getTime() ? candidate : addDays(candidate, 1);
}

function nextWeekly(weekday: number, time: string, from: Date): Date {
  const target = Math.min(7, Math.max(1, Math.trunc(weekday)));
  const offset = (target - isoWeekday(from) + 7) % 7;
  const candidate = addDays(atTime(from, time), offset);
  return candidate.getTime() > from.getTime() ? candidate : addDays(candidate, 7);
}

function nextMonthly(day: number, time: string, from: Date): Date {
  const targetDay = Math.min(28, Math.max(1, Math.trunc(day)));
  const candidate = atTime(from, time);
  candidate.setDate(targetDay);
  if (candidate.getTime() > from.getTime()) {
    return candidate;
  }
  const nextMonth = new Date(from.getFullYear(), from.getMonth() + 1, targetDay);
  const { hours, minutes } = parseTime(time);
  nextMonth.setHours(hours, minutes, 0, 0);
  return nextMonth;
}

function nextInterval(everyMinutes: number, from: Date, lastRunAt?: string): Date {
  const interval = Math.max(1, Math.trunc(everyMinutes)) * 60_000;
  const anchor = lastRunAt ? new Date(lastRunAt) : from;
  let next = anchor.getTime() + interval;
  if (lastRunAt && next <= from.getTime()) {
    const missed = Math.floor((from.getTime() - next) / interval) + 1;
    next += missed * interval;
  }
  return new Date(next);
}

interface CronFields {
  minutes: Set<number>;
  hours: Set<number>;
  days: Set<number>;
  months: Set<number>;
  weekdays: Set<number>;
  dayRestricted: boolean;
  weekdayRestricted: boolean;
}

function parseCronField(
  field: string,
  min: number,
  max: number,
  normalize?: (value: number) => number,
): Set<number> | null {
  const values = new Set<number>();
  const parseNumber = (value: string): number | null => {
    if (!/^\d+$/.test(value)) {
      return null;
    }
    const parsed = Number(value);
    if (parsed < min || parsed > max) {
      return null;
    }
    return parsed;
  };
  for (const part of field.split(',')) {
    const item = part.trim();
    if (!item) {
      return null;
    }
    const [rangeText, stepText] = item.split('/');
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step <= 0) {
      return null;
    }
    let start: number;
    let end: number;
    const range = rangeText ?? '';
    if (range === '*' || range === '?') {
      start = min;
      end = max;
    } else if (range.includes('-')) {
      const [left, right] = range.split('-');
      const parsedLeft = parseNumber(left ?? '');
      const parsedRight = parseNumber(right ?? '');
      if (parsedLeft === null || parsedRight === null || parsedLeft > parsedRight) {
        return null;
      }
      start = parsedLeft;
      end = parsedRight;
    } else {
      const parsed = parseNumber(range);
      if (parsed === null) {
        return null;
      }
      start = parsed;
      end = stepText === undefined ? parsed : max;
    }
    for (let value = start; value <= end; value += step) {
      values.add(normalize ? normalize(value) : value);
    }
  }
  return values.size > 0 ? values : null;
}

export function parseCronExpression(expression: string): CronFields | null {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) {
    return null;
  }
  const [minuteText, hourText, dayText, monthText, weekdayText] = parts;
  const minutes = parseCronField(minuteText ?? '', 0, 59);
  const hours = parseCronField(hourText ?? '', 0, 23);
  const days = parseCronField(dayText ?? '', 1, 31);
  const months = parseCronField(monthText ?? '', 1, 12);
  const weekdays = parseCronField(weekdayText ?? '', 0, 7, (value) => (value === 7 ? 0 : value));
  if (!minutes || !hours || !days || !months || !weekdays) {
    return null;
  }
  return {
    minutes,
    hours,
    days,
    months,
    weekdays,
    dayRestricted: !['*', '?'].includes((dayText ?? '').trim()),
    weekdayRestricted: !['*', '?'].includes((weekdayText ?? '').trim()),
  };
}

export function nextCronAt(expression: string, from: Date = new Date()): Date | null {
  const fields = parseCronExpression(expression);
  if (!fields) {
    return null;
  }
  const date = new Date(from.getTime());
  date.setSeconds(0, 0);
  date.setMinutes(date.getMinutes() + 1);
  const limit = 366 * 24 * 60;
  for (let index = 0; index < limit; index += 1) {
    const dayMatch = fields.days.has(date.getDate());
    const weekdayMatch = fields.weekdays.has(date.getDay());
    const dateMatches =
      fields.dayRestricted && fields.weekdayRestricted
        ? dayMatch || weekdayMatch
        : dayMatch && weekdayMatch;
    if (
      fields.minutes.has(date.getMinutes()) &&
      fields.hours.has(date.getHours()) &&
      fields.months.has(date.getMonth() + 1) &&
      dateMatches
    ) {
      return new Date(date.getTime());
    }
    date.setMinutes(date.getMinutes() + 1);
  }
  return null;
}

export function nextRunAt(
  schedule: Schedule,
  from: Date = new Date(),
  lastRunAt?: string,
): Date | null {
  switch (schedule.type) {
    case 'manual':
    case 'hotkey':
    case 'fileWatch':
    case 'webhook':
    case 'email':
    case 'taskComplete':
    case 'startup':
      return null;
    case 'daily':
      return applyConstraints(schedule, nextDaily(schedule.time, from), (next) =>
        nextDaily(schedule.time, next),
      );
    case 'weekly':
      return applyConstraints(schedule, nextWeekly(schedule.weekday, schedule.time, from), (next) =>
        nextWeekly(schedule.weekday, schedule.time, next),
      );
    case 'monthly':
      return applyConstraints(schedule, nextMonthly(schedule.day, schedule.time, from), (next) =>
        nextMonthly(schedule.day, schedule.time, next),
      );
    case 'interval':
      return applyConstraints(
        schedule,
        nextInterval(schedule.everyMinutes, from, lastRunAt),
        (next) => nextInterval(schedule.everyMinutes, next),
      );
    case 'cron': {
      const candidate = nextCronAt(schedule.expression, from);
      if (!candidate) return null;
      return applyConstraints(
        schedule,
        candidate,
        (next) => nextCronAt(schedule.expression, next) ?? next,
      );
    }
  }
}

export function isDue(task: ScheduledTaskLike, now: Date = new Date()): boolean {
  if (
    task.schedule.type === 'manual' ||
    task.schedule.type === 'hotkey' ||
    task.schedule.type === 'fileWatch' ||
    task.schedule.type === 'webhook' ||
    task.schedule.type === 'email' ||
    task.schedule.type === 'taskComplete' ||
    task.schedule.type === 'startup'
  ) {
    return false;
  }
  if (task.enabled === false || !task.nextRunAt) {
    return false;
  }
  const due = new Date(task.nextRunAt);
  return !Number.isNaN(due.getTime()) && due.getTime() <= now.getTime();
}

export function advanceAfterRun(schedule: Schedule, runAt: Date = new Date()): string | null {
  const next = nextRunAt(schedule, runAt, runAt.toISOString());
  return next ? next.toISOString() : null;
}

function constraintText(schedule: ScheduleConstraints): string {
  const parts: string[] = [];
  if ((schedule.holidays ?? []).length > 0) {
    parts.push(`节假日跳过 ${schedule.holidays?.length ?? 0} 天`);
  }
  if (schedule.maintenanceStart && schedule.maintenanceEnd) {
    parts.push(`维护窗口 ${schedule.maintenanceStart}-${schedule.maintenanceEnd}`);
  }
  return parts.length > 0 ? `（${parts.join('；')}）` : '';
}

function constraintsValid(schedule: ScheduleConstraints): boolean {
  const holidays = schedule.holidays ?? [];
  if (
    holidays.some(
      (item) => !/^\d{4}-\d{2}-\d{2}$/.test(item.trim()) && !/^\d{2}-\d{2}$/.test(item.trim()),
    )
  ) {
    return false;
  }
  const hasStart = Boolean(schedule.maintenanceStart?.trim());
  const hasEnd = Boolean(schedule.maintenanceEnd?.trim());
  if (hasStart !== hasEnd) return false;
  if (
    hasStart &&
    (!/^\d{1,2}:\d{2}$/.test(schedule.maintenanceStart!) ||
      !/^\d{1,2}:\d{2}$/.test(schedule.maintenanceEnd!))
  ) {
    return false;
  }
  return true;
}

export function describeSchedule(schedule: Schedule): string {
  switch (schedule.type) {
    case 'manual':
      return '仅手动运行';
    case 'hotkey':
      return `全局热键 ${normalizeHotkey(schedule.accelerator) ?? schedule.accelerator}`;
    case 'fileWatch':
      return `${FILE_EVENT_LABELS[schedule.event]}：${schedule.path}`;
    case 'webhook':
      return `Webhook ${schedule.method} 127.0.0.1:${schedule.port}${normalizeWebhookPath(schedule.path) ?? schedule.path}`;
    case 'email':
      return `邮件到达：${schedule.host}/${schedule.mailbox || 'INBOX'}（${schedule.username}）${
        schedule.attachmentExtension
          ? ` · 附件 .${schedule.attachmentExtension.replace(/^\./, '')}`
          : schedule.attachmentContains
            ? ` · 附件名含 ${schedule.attachmentContains}`
            : ''
      }`;
    case 'taskComplete':
      return `任务完成后：${schedule.taskName || schedule.taskId}${
        schedule.on === 'success'
          ? '（成功）'
          : schedule.on === 'failure'
            ? '（失败）'
            : '（任意结果）'
      }`;
    case 'startup':
      return schedule.delaySeconds > 0
        ? `DingBanTongShi 启动后 ${schedule.delaySeconds} 秒`
        : 'DingBanTongShi 启动后';
    case 'daily':
      return `每天 ${schedule.time}${constraintText(schedule)}`;
    case 'weekly':
      return `每周${WEEKDAY_LABELS[Math.min(7, Math.max(1, schedule.weekday)) - 1]} ${schedule.time}${constraintText(schedule)}`;
    case 'monthly':
      return `每月 ${schedule.day} 日 ${schedule.time}${constraintText(schedule)}`;
    case 'interval':
      return `每 ${schedule.everyMinutes} 分钟${constraintText(schedule)}`;
    case 'cron':
      return `Cron ${schedule.expression}${constraintText(schedule)}`;
  }
}

export function isScheduleValid(schedule: Schedule): boolean {
  switch (schedule.type) {
    case 'manual':
      return true;
    case 'hotkey':
      return isHotkeyValid(schedule.accelerator);
    case 'fileWatch':
      return (
        schedule.path.trim().length > 0 &&
        (schedule.event === 'appeared' ||
          schedule.event === 'changed' ||
          schedule.event === 'deleted')
      );
    case 'webhook':
      return (
        Number.isInteger(schedule.port) &&
        schedule.port >= 1 &&
        schedule.port <= 65535 &&
        (schedule.method === 'POST' || schedule.method === 'GET') &&
        normalizeWebhookPath(schedule.path) !== null
      );
    case 'email':
      return (
        schedule.host.trim().length > 0 &&
        Number.isInteger(schedule.port) &&
        schedule.port >= 1 &&
        schedule.port <= 65535 &&
        schedule.username.trim().length > 0 &&
        schedule.mailbox.trim().length > 0 &&
        (Boolean(schedule.password) || Boolean(schedule.secretName))
      );
    case 'taskComplete':
      return (
        schedule.taskId.trim().length > 0 &&
        (schedule.on === 'success' || schedule.on === 'failure' || schedule.on === 'any')
      );
    case 'startup':
      return (
        Number.isInteger(schedule.delaySeconds) &&
        schedule.delaySeconds >= 0 &&
        schedule.delaySeconds <= 3600
      );
    case 'daily':
      return /^\d{1,2}:\d{2}$/.test(schedule.time) && constraintsValid(schedule);
    case 'weekly':
      return (
        /^\d{1,2}:\d{2}$/.test(schedule.time) &&
        Number.isInteger(schedule.weekday) &&
        schedule.weekday >= 1 &&
        schedule.weekday <= 7 &&
        constraintsValid(schedule)
      );
    case 'monthly':
      return (
        /^\d{1,2}:\d{2}$/.test(schedule.time) &&
        Number.isInteger(schedule.day) &&
        schedule.day >= 1 &&
        schedule.day <= 28 &&
        constraintsValid(schedule)
      );
    case 'interval':
      return (
        Number.isInteger(schedule.everyMinutes) &&
        schedule.everyMinutes >= 1 &&
        constraintsValid(schedule)
      );
    case 'cron':
      return parseCronExpression(schedule.expression) !== null && constraintsValid(schedule);
  }
}

export function nextRunLabel(nextRunAtValue: string | null | undefined): string {
  if (!nextRunAtValue) {
    return '未安排';
  }
  const date = new Date(nextRunAtValue);
  if (Number.isNaN(date.getTime())) {
    return '未安排';
  }
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
