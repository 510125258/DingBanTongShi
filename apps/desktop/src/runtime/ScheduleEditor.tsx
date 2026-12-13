import { Alert, Flex, Form, Select, Typography } from 'antd';
import { UiButton, UiInput } from '../ui/antd';
import { useEffect, useState } from 'react';

import { isScheduleValid, normalizeHotkey, type Schedule } from '@dingbantongshi/local-scheduler';

import { scheduleText, weekdayLabel } from './scheduleText';

import { useRuntime } from './RuntimeContext';
import { t } from '../i18n';

interface ScheduleEditorProps {
  schedule: Schedule;
  onChange: (schedule: Schedule) => void;
}

export function ScheduleEditor({ schedule, onChange }: ScheduleEditorProps) {
  const runtime = useRuntime();
  const [capturing, setCapturing] = useState(false);

  useEffect(() => {
    if (!capturing) {
      return;
    }
    function capture(event: KeyboardEvent): void {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setCapturing(false);
        return;
      }
      if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) {
        return;
      }
      const parts: string[] = [];
      if (event.ctrlKey) parts.push('Ctrl');
      if (event.altKey) parts.push('Alt');
      if (event.shiftKey) parts.push('Shift');
      parts.push(event.key.length === 1 ? event.key.toUpperCase() : event.key);
      const accelerator = normalizeHotkey(parts.join('+'));
      if (accelerator) {
        onChange({ type: 'hotkey', accelerator });
        setCapturing(false);
      }
    }
    window.addEventListener('keydown', capture, true);
    return () => window.removeEventListener('keydown', capture, true);
  }, [capturing, onChange]);

  function changeType(type: Schedule['type']): void {
    if (type === 'manual') onChange({ type: 'manual' });
    if (type === 'hotkey') onChange({ type: 'hotkey', accelerator: 'Ctrl+Alt+F1' });
    if (type === 'fileWatch') {
      onChange({ type: 'fileWatch', path: '', event: 'changed' });
    }
    if (type === 'webhook') {
      onChange({
        type: 'webhook',
        port: 8789,
        path: '/dingbantongshi',
        method: 'POST',
      });
    }
    if (type === 'email') {
      onChange({
        type: 'email',
        host: '',
        port: 993,
        username: '',
        mailbox: 'INBOX',
        password: '',
      });
    }
    if (type === 'taskComplete') {
      const target = runtime.tasks[0];
      onChange({
        type: 'taskComplete',
        taskId: target?.id ?? '',
        taskName: target?.name,
        on: 'success',
      });
    }
    if (type === 'startup') onChange({ type: 'startup', delaySeconds: 10 });
    if (type === 'daily') onChange({ type: 'daily', time: '09:00' });
    if (type === 'weekly') onChange({ type: 'weekly', weekday: 1, time: '09:00' });
    if (type === 'monthly') onChange({ type: 'monthly', day: 1, time: '09:00' });
    if (type === 'interval') onChange({ type: 'interval', everyMinutes: 60 });
    if (type === 'cron') onChange({ type: 'cron', expression: '0 9 * * 1-5' });
  }

  return (
    <Form layout="vertical" component={false} className="schedule-editor">
      <Form.Item label={t('ui.runtime.scheduleEditor.whenToRun')}>
        <Select
          id="schedule-type"
          showSearch
          optionFilterProp="label"
          value={schedule.type}
          onChange={(value) => changeType(value as Schedule['type'])}
          options={[
            { value: 'manual', label: t('ui.runtime.scheduleEditor.onlyRunManually') },
            { value: 'hotkey', label: t('ui.runtime.scheduleEditor.whenTheGlobalHotkeyIsPressed') },
            {
              value: 'fileWatch',
              label: t('ui.runtime.scheduleEditor.whenFilesAppearChangeDelete'),
            },
            { value: 'webhook', label: t('ui.runtime.scheduleEditor.whenAWebhookIsReceived') },
            { value: 'email', label: t('ui.runtime.scheduleEditor.whenANewEmailIsReceived') },
            {
              value: 'taskComplete',
              label: t('ui.runtime.scheduleEditor.afterOtherTasksAreCompleted'),
            },
            {
              value: 'startup',
              label: t('ui.runtime.scheduleEditor.afterDingBanTongShiStartupLogin'),
            },
            { value: 'daily', label: t('ui.runtime.scheduleEditor.everyDay') },
            { value: 'weekly', label: t('ui.runtime.scheduleEditor.weekly') },
            { value: 'monthly', label: t('ui.runtime.scheduleEditor.monthly') },
            { value: 'interval', label: t('ui.runtime.scheduleEditor.everyOnceInAWhile') },
            { value: 'cron', label: t('ui.runtime.scheduleEditor.cronExpression') },
          ]}
        />
      </Form.Item>

      {schedule.type === 'hotkey' ? (
        <Flex align="center" gap={8} wrap className="schedule-row">
          <UiInput
            className="text-input"
            value={schedule.accelerator}
            onChange={(event) => onChange({ type: 'hotkey', accelerator: event.target.value })}
            placeholder={t('ui.runtime.scheduleEditor.forExampleCtrlAltF1')}
            aria-label={t('ui.runtime.scheduleEditor.globalHotkeys')}
          />
          <UiButton
            type="button"
            className="secondary"
            onClick={() => setCapturing((value) => !value)}
          >
            {capturing
              ? t('ui.runtime.scheduleEditor.pleasePressTheKeyCombination')
              : t('ui.runtime.scheduleEditor.recordHotkeys')}
          </UiButton>
        </Flex>
      ) : null}

      {schedule.type === 'fileWatch' ? (
        <>
          <Flex align="center" gap={8} wrap className="schedule-row">
            <UiInput
              className="text-input"
              value={schedule.path}
              onChange={(event) => onChange({ ...schedule, path: event.target.value })}
              placeholder={t('ui.runtime.scheduleEditor.forExampleCDingBanTongShiImportOrdersXlsx')}
              aria-label={t('ui.runtime.scheduleEditor.monitoredFilesOrFolders')}
            />
          </Flex>
          <Flex align="center" gap={8} wrap className="schedule-row">
            <span>{t('ui.runtime.scheduleEditor.inFile')}</span>
            <Select
              value={schedule.event}
              onChange={(value) =>
                onChange({
                  ...schedule,
                  event: value as typeof schedule.event,
                })
              }
              options={[
                { value: 'appeared', label: t('ui.runtime.scheduleEditor.whenItOccurs') },
                { value: 'changed', label: t('ui.runtime.scheduleEditor.whenContentChanges') },
                { value: 'deleted', label: t('ui.runtime.scheduleEditor.whenDeleted') },
              ]}
            />
            <span>{t('ui.runtime.scheduleEditor.trigger')}</span>
          </Flex>
        </>
      ) : null}

      {schedule.type === 'webhook' ? (
        <>
          <Flex align="center" gap={8} wrap className="schedule-row">
            <span>{t('ui.runtime.scheduleEditor.port')}</span>
            <UiInput
              className="text-input"
              type="number"
              min={1}
              max={65535}
              value={schedule.port}
              onChange={(event) => onChange({ ...schedule, port: Number(event.target.value) })}
            />
            <Select
              value={schedule.method}
              onChange={(value) =>
                onChange({
                  ...schedule,
                  method: value as typeof schedule.method,
                })
              }
              options={[
                { value: 'POST', label: 'POST' },
                { value: 'GET', label: 'GET' },
              ]}
            />
          </Flex>
          <Flex align="center" gap={8} wrap className="schedule-row">
            <UiInput
              className="text-input"
              value={schedule.path}
              onChange={(event) => onChange({ ...schedule, path: event.target.value })}
              placeholder="/dingbantongshi/orders"
              aria-label={t('ui.runtime.scheduleEditor.webhookPath')}
            />
          </Flex>
          <Flex align="center" gap={8} wrap className="schedule-row">
            <span>{t('ui.runtime.scheduleEditor.token')}</span>
            <UiInput
              className="text-input"
              value={schedule.secret ?? ''}
              onChange={(event) => onChange({ ...schedule, secret: event.target.value })}
              placeholder={t('ui.runtime.scheduleEditor.optionalRequestHeaderXDingBanTongShiToken')}
              aria-label={t('ui.runtime.scheduleEditor.webhookToken')}
            />
          </Flex>
        </>
      ) : null}

      {schedule.type === 'email' ? (
        <>
          <Flex align="center" gap={8} wrap className="schedule-row">
            <span>IMAP</span>
            <UiInput
              className="text-input"
              value={schedule.host}
              onChange={(event) => onChange({ ...schedule, host: event.target.value })}
              placeholder="imap.example.com"
              aria-label={t('ui.runtime.scheduleEditor.imapServer')}
            />
            <UiInput
              className="text-input"
              type="number"
              min={1}
              max={65535}
              value={schedule.port}
              onChange={(event) => onChange({ ...schedule, port: Number(event.target.value) })}
              aria-label={t('ui.runtime.scheduleEditor.imapPort')}
            />
          </Flex>
          <Flex align="center" gap={8} wrap className="schedule-row">
            <span>{t('ui.runtime.scheduleEditor.accountNumber')}</span>
            <UiInput
              className="text-input"
              value={schedule.username}
              onChange={(event) => onChange({ ...schedule, username: event.target.value })}
              placeholder="ops@example.com"
              aria-label={t('ui.runtime.scheduleEditor.emailAccount')}
            />
          </Flex>
          <Flex align="center" gap={8} wrap className="schedule-row">
            <span>{t('ui.runtime.scheduleEditor.password')}</span>
            <UiInput
              className="text-input"
              type="password"
              value={schedule.password ?? ''}
              onChange={(event) => onChange({ ...schedule, password: event.target.value })}
              placeholder={t('ui.runtime.scheduleEditor.emailPasswordOrAuthorizationCode')}
              aria-label={t('ui.runtime.scheduleEditor.emailPassword')}
            />
            <UiInput
              className="text-input"
              value={schedule.secretName ?? ''}
              onChange={(event) => onChange({ ...schedule, secretName: event.target.value })}
              placeholder={t('ui.runtime.scheduleEditor.orLocalCredentialName')}
              aria-label={t('ui.runtime.scheduleEditor.emailCredentialName')}
            />
          </Flex>
          <Flex align="center" gap={8} wrap className="schedule-row">
            <span>{t('ui.runtime.scheduleEditor.folder')}</span>
            <UiInput
              className="text-input"
              value={schedule.mailbox}
              onChange={(event) => onChange({ ...schedule, mailbox: event.target.value })}
              placeholder="INBOX"
              aria-label={t('ui.runtime.scheduleEditor.mailboxFolder')}
            />
          </Flex>
          <Flex align="center" gap={8} wrap className="schedule-row">
            <UiInput
              className="text-input"
              value={schedule.fromContains ?? ''}
              onChange={(event) => onChange({ ...schedule, fromContains: event.target.value })}
              placeholder={t('ui.runtime.scheduleEditor.senderIncludesOptional')}
              aria-label={t('ui.runtime.scheduleEditor.senderFilter')}
            />
            <UiInput
              className="text-input"
              value={schedule.subjectContains ?? ''}
              onChange={(event) => onChange({ ...schedule, subjectContains: event.target.value })}
              placeholder={t('ui.runtime.scheduleEditor.themeContainsOptional')}
              aria-label={t('ui.runtime.scheduleEditor.topicFiltering')}
            />
          </Flex>
          <Flex align="center" gap={8} wrap className="schedule-row">
            <UiInput
              className="text-input"
              value={schedule.attachmentContains ?? ''}
              onChange={(event) =>
                onChange({ ...schedule, attachmentContains: event.target.value })
              }
              placeholder={t('ui.runtime.scheduleEditor.attachmentNameContainsOptional')}
              aria-label={t('ui.runtime.scheduleEditor.attachmentNameFilter')}
            />
            <UiInput
              className="text-input"
              value={schedule.attachmentExtension ?? ''}
              onChange={(event) =>
                onChange({ ...schedule, attachmentExtension: event.target.value })
              }
              placeholder={t('ui.runtime.scheduleEditor.attachmentExtensionExampleXlsx')}
              aria-label={t('ui.runtime.scheduleEditor.attachmentExtensionFilter')}
            />
          </Flex>
          <Flex align="center" gap={8} wrap className="schedule-row">
            <span>{t('ui.runtime.scheduleEditor.saveAttachmentsTo')}</span>
            <UiInput
              className="text-input"
              value={schedule.attachmentDir ?? ''}
              onChange={(event) => onChange({ ...schedule, attachmentDir: event.target.value })}
              placeholder={t('ui.runtime.scheduleEditor.attachmentDirectoryOptional')}
              aria-label={t('ui.runtime.scheduleEditor.attachmentDirectory')}
            />
          </Flex>
        </>
      ) : null}

      {schedule.type === 'taskComplete' ? (
        <>
          <Flex align="center" gap={8} wrap className="schedule-row">
            <Select
              value={schedule.taskId}
              onChange={(value) => {
                const task = runtime.tasks.find((item) => item.id === value);
                onChange({
                  ...schedule,
                  taskId: value,
                  taskName: task?.name,
                });
              }}
              options={[
                { value: '', label: t('ui.runtime.scheduleEditor.selectSourceTask') },
                ...runtime.tasks.map((task) => ({ value: task.id, label: task.name })),
              ]}
            />
          </Flex>
          <Flex align="center" gap={8} wrap className="schedule-row">
            <span>{t('ui.runtime.scheduleEditor.onTask')}</span>
            <Select
              value={schedule.on}
              onChange={(value) =>
                onChange({
                  ...schedule,
                  on: value as typeof schedule.on,
                })
              }
              options={[
                { value: 'success', label: t('ui.runtime.scheduleEditor.runSuccessfully') },
                { value: 'failure', label: t('ui.runtime.scheduleEditor.runFailed') },
                { value: 'any', label: t('ui.runtime.scheduleEditor.anyResult') },
              ]}
            />
            <span>{t('ui.runtime.scheduleEditor.postTrigger')}</span>
          </Flex>
        </>
      ) : null}

      {schedule.type === 'startup' ? (
        <Flex align="center" gap={8} wrap className="schedule-row">
          <span>{t('ui.runtime.scheduleEditor.waitAfterStartup')}</span>
          <UiInput
            className="text-input"
            type="number"
            min={0}
            max={3600}
            value={schedule.delaySeconds}
            onChange={(event) =>
              onChange({
                ...schedule,
                delaySeconds: Math.max(0, Number(event.target.value) || 0),
              })
            }
          />
          <span>{t('ui.runtime.scheduleEditor.runAgainInSeconds')}</span>
        </Flex>
      ) : null}

      {schedule.type === 'daily' ? (
        <Flex align="center" gap={8} wrap className="schedule-row">
          <span>{t('ui.runtime.scheduleEditor.everyDay')}</span>
          <UiInput
            className="text-input"
            type="time"
            value={schedule.time}
            onChange={(event) => onChange({ ...schedule, time: event.target.value })}
          />
        </Flex>
      ) : null}

      {schedule.type === 'weekly' ? (
        <Flex align="center" gap={8} wrap className="schedule-row">
          <Select
            value={schedule.weekday}
            onChange={(value) => onChange({ ...schedule, weekday: Number(value) })}
            options={Array.from({ length: 7 }, (_, index) => ({
              value: index + 1,
              label: weekdayLabel(index + 1),
            }))}
          />
          <UiInput
            className="text-input"
            type="time"
            value={schedule.time}
            onChange={(event) => onChange({ ...schedule, time: event.target.value })}
          />
        </Flex>
      ) : null}

      {schedule.type === 'monthly' ? (
        <Flex align="center" gap={8} wrap className="schedule-row">
          <span>{t('ui.runtime.scheduleEditor.monthly')}</span>
          <UiInput
            className="text-input"
            type="number"
            min={1}
            max={28}
            value={schedule.day}
            onChange={(event) => onChange({ ...schedule, day: Number(event.target.value) })}
          />
          <span>{t('ui.runtime.scheduleEditor.day')}</span>
          <UiInput
            className="text-input"
            type="time"
            value={schedule.time}
            onChange={(event) => onChange({ ...schedule, time: event.target.value })}
          />
        </Flex>
      ) : null}

      {schedule.type === 'interval' ? (
        <Flex align="center" gap={8} wrap className="schedule-row">
          <span>{t('ui.runtime.scheduleEditor.every')}</span>
          <UiInput
            className="text-input"
            type="number"
            min={1}
            value={schedule.everyMinutes}
            onChange={(event) =>
              onChange({ ...schedule, everyMinutes: Number(event.target.value) })
            }
          />
          <span>{t('ui.runtime.scheduleEditor.runOnceEveryMinute')}</span>
        </Flex>
      ) : null}

      {schedule.type === 'cron' ? (
        <Flex align="center" gap={8} wrap className="schedule-row">
          <span>Cron</span>
          <UiInput
            className="text-input"
            value={schedule.expression}
            onChange={(event) => onChange({ ...schedule, expression: event.target.value })}
            placeholder="0 9 * * 1-5"
            aria-label={t('ui.runtime.scheduleEditor.cronExpression')}
          />
        </Flex>
      ) : null}

      {schedule.type === 'daily' ||
      schedule.type === 'weekly' ||
      schedule.type === 'monthly' ||
      schedule.type === 'interval' ||
      schedule.type === 'cron' ? (
        <>
          <Flex align="center" gap={8} wrap className="schedule-row">
            <span>{t('ui.runtime.scheduleEditor.holidays')}</span>
            <UiInput
              className="text-input"
              value={(schedule.holidays ?? []).join(', ')}
              onChange={(event) =>
                onChange({
                  ...schedule,
                  holidays: event.target.value
                    .split(/[,，\s]+/)
                    .map((item) => item.trim())
                    .filter(Boolean),
                })
              }
              placeholder={t('ui.runtime.scheduleEditor.holidayPlaceholder')}
              aria-label={t('ui.runtime.scheduleEditor.holidays')}
            />
          </Flex>
          <Flex align="center" gap={8} wrap className="schedule-row">
            <span>{t('ui.runtime.scheduleEditor.maintenanceWindow')}</span>
            <UiInput
              className="text-input"
              type="time"
              value={schedule.maintenanceStart ?? ''}
              onChange={(event) =>
                onChange({ ...schedule, maintenanceStart: event.target.value || undefined })
              }
              aria-label={t('ui.runtime.scheduleEditor.maintenanceStart')}
            />
            <span>{t('ui.runtime.scheduleEditor.to')}</span>
            <UiInput
              className="text-input"
              type="time"
              value={schedule.maintenanceEnd ?? ''}
              onChange={(event) =>
                onChange({ ...schedule, maintenanceEnd: event.target.value || undefined })
              }
              aria-label={t('ui.runtime.scheduleEditor.maintenanceEnd')}
            />
          </Flex>
        </>
      ) : null}

      <Alert
        type={isScheduleValid(schedule) ? 'info' : 'warning'}
        showIcon
        title={
          isScheduleValid(schedule)
            ? schedule.type === 'hotkey' ||
              schedule.type === 'fileWatch' ||
              schedule.type === 'webhook' ||
              schedule.type === 'email' ||
              schedule.type === 'taskComplete' ||
              schedule.type === 'startup'
              ? scheduleText(schedule)
              : t('ui.runtime.scheduleEditor.will', { value: scheduleText(schedule) })
            : schedule.type === 'hotkey'
              ? t('ui.runtime.scheduleEditor.pleaseUseCtrlAltShiftToAddA')
              : schedule.type === 'fileWatch'
                ? t('ui.runtime.scheduleEditor.pleaseFillInTheFileOrFolderTo')
                : schedule.type === 'webhook'
                  ? t('ui.runtime.scheduleEditor.pleaseCheckThePortPathAndRequestMethod')
                  : schedule.type === 'email'
                    ? t('ui.runtime.scheduleEditor.pleaseFillInTheImapServerAccountFolder')
                    : schedule.type === 'taskComplete'
                      ? t('ui.runtime.scheduleEditor.pleaseSelectASourceTaskAndCompletionCriteria')
                      : schedule.type === 'startup'
                        ? t('ui.runtime.scheduleEditor.theStartupDelayNeedsToBe0To')
                        : schedule.type === 'cron'
                          ? t('ui.runtime.scheduleEditor.cronRequires5SegmentsMinuteHourDayMonth')
                          : t('ui.runtime.scheduleEditor.timeSettingsAreIncompletePleaseCheck')
        }
      />
      <Typography.Paragraph type="secondary" className="hint">
        {schedule.type === 'hotkey'
          ? t('ui.runtime.scheduleEditor.whileDingBanTongShiIsOpenPressingThisHotkeyIn')
          : schedule.type === 'fileWatch'
            ? t('ui.runtime.scheduleEditor.whileDingBanTongShiRemainsOpenItChecksForFile')
            : schedule.type === 'webhook'
              ? t('ui.runtime.scheduleEditor.dingbantongshiListensOnTheLocalMachine1270')
              : schedule.type === 'email'
                ? t('ui.runtime.scheduleEditor.dingbantongshiPeriodicallyChecksForNewMailViaImap')
                : schedule.type === 'taskComplete'
                  ? t('ui.runtime.scheduleEditor.triggeredAfterTheSourceTaskHasFinishedRunning')
                  : schedule.type === 'startup'
                    ? t(
                        'ui.runtime.scheduleEditor.firedAfterDingBanTongShiStartsToHaveDingBanTongShiStart',
                      )
                    : schedule.type === 'cron'
                      ? t('ui.runtime.scheduleEditor.formatFor5SegmentsMinuteHourDayMonth')
                      : t('ui.runtime.scheduleEditor.dingbantongshiWillNotRunWhenClosedKeepThe')}
      </Typography.Paragraph>
    </Form>
  );
}
