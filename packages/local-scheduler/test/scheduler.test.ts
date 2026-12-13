import { describe, expect, it } from 'vitest';

import {
  advanceAfterRun,
  describeSchedule,
  parseCronExpression,
  isDue,
  isHotkeyValid,
  isScheduleValid,
  nextRunAt,
  normalizeHotkey,
  normalizeWebhookPath,
  parseTime,
} from '../src/index';

const mondayMorning = new Date(2026, 11, 7, 8, 0, 0, 0);

function isoWeekday(date: Date): number {
  return date.getDay() === 0 ? 7 : date.getDay();
}

describe('local scheduler', () => {
  it('parses times with safe defaults', () => {
    expect(parseTime('09:30')).toEqual({ hours: 9, minutes: 30 });
    expect(parseTime('99:99')).toEqual({ hours: 23, minutes: 59 });
    expect(parseTime('bad')).toEqual({ hours: 9, minutes: 0 });
  });

  it('normalizes global hotkeys and rejects incomplete combinations', () => {
    expect(normalizeHotkey('ctrl+alt+f1')).toBe('Ctrl+Alt+F1');
    expect(normalizeHotkey('Control + Shift + a')).toBe('Ctrl+Shift+A');
    expect(normalizeHotkey('alt+pageup')).toBe('Alt+PageUp');
    expect(normalizeHotkey('f1')).toBeNull();
    expect(normalizeHotkey('ctrl+alt+a+b')).toBeNull();
    expect(normalizeHotkey('win+f1')).toBeNull();
    expect(isHotkeyValid('Ctrl+Alt+F1')).toBe(true);
    expect(isHotkeyValid('Ctrl+Alt')).toBe(false);
  });

  it('hotkey schedules are triggered externally and never become due', () => {
    const schedule = { type: 'hotkey' as const, accelerator: 'ctrl+alt+f1' };

    expect(nextRunAt(schedule, mondayMorning)).toBeNull();
    expect(isDue({ schedule, nextRunAt: '2026-12-01T00:00:00.000Z' })).toBe(false);
    expect(describeSchedule(schedule)).toBe('全局热键 Ctrl+Alt+F1');
    expect(isScheduleValid(schedule)).toBe(true);
    expect(isScheduleValid({ type: 'hotkey', accelerator: 'f1' })).toBe(false);
  });

  it('describes and validates file and webhook triggers', () => {
    const file = {
      type: 'fileWatch' as const,
      path: 'C:\\DingBanTongShi\\导入\\订单.xlsx',
      event: 'appeared' as const,
    };
    const webhook = {
      type: 'webhook' as const,
      port: 8789,
      path: '/dingbantongshi/orders',
      method: 'POST' as const,
      secret: 'token',
    };

    expect(describeSchedule(file)).toBe('文件出现：C:\\DingBanTongShi\\导入\\订单.xlsx');
    expect(describeSchedule(webhook)).toBe('Webhook POST 127.0.0.1:8789/dingbantongshi/orders');
    expect(nextRunAt(file, mondayMorning)).toBeNull();
    expect(nextRunAt(webhook, mondayMorning)).toBeNull();
    expect(isDue({ schedule: file, nextRunAt: '2026-12-01T00:00:00.000Z' })).toBe(false);
    expect(isDue({ schedule: webhook, nextRunAt: '2026-12-01T00:00:00.000Z' })).toBe(false);
    expect(isScheduleValid(file)).toBe(true);
    expect(isScheduleValid(webhook)).toBe(true);
    expect(isScheduleValid({ ...file, path: '  ' })).toBe(false);
    expect(isScheduleValid({ ...webhook, port: 0 })).toBe(false);
    expect(isScheduleValid({ ...webhook, path: 'bad path' })).toBe(false);
  });

  it('describes and validates email and task-complete triggers', () => {
    const email = {
      type: 'email' as const,
      host: 'imap.example.com',
      port: 993,
      username: 'ops@example.com',
      password: 'secret',
      mailbox: 'INBOX',
      fromContains: 'orders@example.com',
      subjectContains: '新订单',
    };
    const complete = {
      type: 'taskComplete' as const,
      taskId: 'task-1',
      taskName: '下载订单',
      on: 'success' as const,
    };

    expect(describeSchedule(email)).toBe('邮件到达：imap.example.com/INBOX（ops@example.com）');
    expect(describeSchedule(complete)).toBe('任务完成后：下载订单（成功）');
    expect(nextRunAt(email, mondayMorning)).toBeNull();
    expect(nextRunAt(complete, mondayMorning)).toBeNull();
    expect(isDue({ schedule: email, nextRunAt: '2026-12-01T00:00:00.000Z' })).toBe(false);
    expect(isDue({ schedule: complete, nextRunAt: '2026-12-01T00:00:00.000Z' })).toBe(false);
    expect(isScheduleValid(email)).toBe(true);
    expect(isScheduleValid(complete)).toBe(true);
    expect(isScheduleValid({ ...email, password: undefined, secretName: '' })).toBe(false);
    expect(isScheduleValid({ ...email, port: 0 })).toBe(false);
    expect(isScheduleValid({ ...complete, taskId: '' })).toBe(false);
  });

  it('describes and validates startup triggers', () => {
    expect(describeSchedule({ type: 'startup', delaySeconds: 10 })).toBe(
      'DingBanTongShi 启动后 10 秒',
    );
    expect(describeSchedule({ type: 'startup', delaySeconds: 0 })).toBe('DingBanTongShi 启动后');
    expect(nextRunAt({ type: 'startup', delaySeconds: 10 }, mondayMorning)).toBeNull();
    expect(
      isDue({
        schedule: { type: 'startup', delaySeconds: 10 },
        nextRunAt: '2026-12-01T00:00:00.000Z',
      }),
    ).toBe(false);
    expect(isScheduleValid({ type: 'startup', delaySeconds: 10 })).toBe(true);
    expect(isScheduleValid({ type: 'startup', delaySeconds: -1 })).toBe(false);
    expect(isScheduleValid({ type: 'startup', delaySeconds: 3601 })).toBe(false);
  });

  it('normalizes webhook paths', () => {
    expect(normalizeWebhookPath('dingbantongshi/orders')).toBe('/dingbantongshi/orders');
    expect(normalizeWebhookPath('/dingbantongshi/orders/')).toBe('/dingbantongshi/orders');
    expect(normalizeWebhookPath('/')).toBe('/');
    expect(normalizeWebhookPath('bad path')).toBeNull();
    expect(normalizeWebhookPath('   ')).toBeNull();
  });

  it('manual schedules never become due', () => {
    expect(nextRunAt({ type: 'manual' }, mondayMorning)).toBeNull();
    expect(isDue({ schedule: { type: 'manual' }, nextRunAt: '2026-12-01T00:00:00.000Z' })).toBe(
      false,
    );
  });

  it('daily schedules run today or tomorrow', () => {
    const later = nextRunAt({ type: 'daily', time: '09:00' }, mondayMorning);
    const earlier = nextRunAt({ type: 'daily', time: '07:00' }, mondayMorning);

    expect(later?.getDate()).toBe(7);
    expect(later?.getHours()).toBe(9);
    expect(earlier?.getDate()).toBe(8);
    expect(earlier?.getHours()).toBe(7);
  });

  it('weekly schedules find the next matching weekday', () => {
    const weekday = isoWeekday(mondayMorning);
    const sameDayLater = nextRunAt({ type: 'weekly', weekday, time: '09:00' }, mondayMorning);
    const sameDayEarlier = nextRunAt({ type: 'weekly', weekday, time: '07:00' }, mondayMorning);

    expect(sameDayLater?.getDate()).toBe(7);
    expect(sameDayEarlier?.getDate()).toBe(14);
  });

  it('weekly schedules roll to another weekday', () => {
    const target = isoWeekday(mondayMorning) === 7 ? 1 : isoWeekday(mondayMorning) + 1;
    const next = nextRunAt({ type: 'weekly', weekday: target, time: '09:00' }, mondayMorning);

    expect(next?.getDate()).toBe(8);
  });

  it('monthly schedules run this month or next month and roll over the year', () => {
    const thisMonth = nextRunAt({ type: 'monthly', day: 10, time: '09:00' }, mondayMorning);
    const nextMonth = nextRunAt({ type: 'monthly', day: 1, time: '09:00' }, mondayMorning);

    expect(thisMonth?.getMonth()).toBe(11);
    expect(thisMonth?.getDate()).toBe(10);
    expect(nextMonth?.getFullYear()).toBe(2027);
    expect(nextMonth?.getMonth()).toBe(0);
    expect(nextMonth?.getDate()).toBe(1);
  });

  it('skips holidays and maintenance windows', () => {
    const holiday = nextRunAt(
      { type: 'daily', time: '09:00', holidays: ['2026-12-07'] },
      mondayMorning,
    );
    expect(holiday?.getDate()).toBe(8);
    expect(holiday?.getHours()).toBe(9);

    const maintenance = nextRunAt(
      {
        type: 'daily',
        time: '09:00',
        maintenanceStart: '08:00',
        maintenanceEnd: '10:00',
      },
      mondayMorning,
    );
    expect(maintenance?.getDate()).toBe(7);
    expect(maintenance?.getHours()).toBe(10);
    expect(maintenance?.getMinutes()).toBe(0);

    const cron = nextRunAt(
      { type: 'cron', expression: '0 9 * * *', holidays: ['12-07'] },
      mondayMorning,
    );
    expect(cron?.getDate()).toBe(8);

    expect(describeSchedule({ type: 'daily', time: '09:00', holidays: ['2026-12-07'] })).toContain(
      '节假日跳过',
    );
    expect(isScheduleValid({ type: 'daily', time: '09:00', holidays: ['2026-12-07'] })).toBe(true);
    expect(isScheduleValid({ type: 'daily', time: '09:00', holidays: ['bad-date'] })).toBe(false);
    expect(isScheduleValid({ type: 'daily', time: '09:00', maintenanceStart: '08:00' })).toBe(
      false,
    );
  });

  it('interval schedules anchor to the last run and catch up', () => {
    const first = nextRunAt({ type: 'interval', everyMinutes: 30 }, mondayMorning);
    const anchored = nextRunAt(
      { type: 'interval', everyMinutes: 30 },
      mondayMorning,
      new Date(2026, 11, 7, 6, 0, 0, 0).toISOString(),
    );

    expect(first?.getTime()).toBe(mondayMorning.getTime() + 30 * 60_000);
    expect(anchored?.getTime()).toBe(new Date(2026, 11, 7, 8, 30, 0, 0).getTime());
  });

  it('marks tasks due only when enabled and nextRunAt is in the past', () => {
    const schedule = { type: 'daily' as const, time: '09:00' };

    expect(isDue({ schedule, nextRunAt: '2026-12-07T00:00:00.000Z' }, mondayMorning)).toBe(true);
    expect(
      isDue({ schedule, enabled: false, nextRunAt: '2026-12-07T00:00:00.000Z' }, mondayMorning),
    ).toBe(false);
    expect(isDue({ schedule, nextRunAt: null }, mondayMorning)).toBe(false);
  });

  it('advances schedules after a run', () => {
    const next = advanceAfterRun({ type: 'daily', time: '09:00' }, mondayMorning);

    expect(next).toBeTruthy();
    expect(new Date(next!).getTime()).toBeGreaterThan(mondayMorning.getTime());
  });

  it('describes and validates schedules', () => {
    expect(describeSchedule({ type: 'daily', time: '09:30' })).toBe('每天 09:30');
    expect(describeSchedule({ type: 'interval', everyMinutes: 15 })).toBe('每 15 分钟');
    expect(describeSchedule({ type: 'manual' })).toBe('仅手动运行');
    expect(describeSchedule({ type: 'weekly', weekday: 1, time: '08:00' })).toBe('每周周一 08:00');

    expect(isScheduleValid({ type: 'daily', time: '09:00' })).toBe(true);
    expect(isScheduleValid({ type: 'weekly', weekday: 0, time: '09:00' })).toBe(false);
    expect(isScheduleValid({ type: 'monthly', day: 29, time: '09:00' })).toBe(false);
    expect(isScheduleValid({ type: 'interval', everyMinutes: 0 })).toBe(false);
  });
});

describe('cron schedules', () => {
  it('validates standard five-field expressions', () => {
    expect(parseCronExpression('0 9 * * 1-5')).not.toBeNull();
    expect(parseCronExpression('*/15 8-18 * * *')).not.toBeNull();
    expect(parseCronExpression('0 9 * *')).toBeNull();
    expect(parseCronExpression('61 * * * *')).toBeNull();
  });

  it('computes the next matching minute', () => {
    const from = new Date(2026, 0, 5, 10, 7, 30);
    const next = nextRunAt({ type: 'cron', expression: '*/15 * * * *' }, from);
    expect(next).not.toBeNull();
    expect(next?.getHours()).toBe(10);
    expect(next?.getMinutes()).toBe(15);
  });

  it('handles weekday ranges', () => {
    const monday = new Date(2026, 0, 5, 10, 0, 0);
    const next = nextRunAt({ type: 'cron', expression: '0 9 * * 1-5' }, monday);
    expect(next?.getDay()).toBe(2);
    expect(next?.getHours()).toBe(9);
    expect(describeSchedule({ type: 'cron', expression: '0 9 * * 1-5' })).toBe('Cron 0 9 * * 1-5');
  });

  it('treats cron as due when nextRunAt is past', () => {
    const schedule = { type: 'cron' as const, expression: '0 9 * * *' };
    expect(
      isDue(
        { schedule, nextRunAt: new Date(2026, 0, 5, 10, 0).toISOString() },
        new Date(2026, 0, 5, 10, 1),
      ),
    ).toBe(true);
  });
});
