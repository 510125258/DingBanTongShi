import { Alert, Form, Input, InputNumber, Modal, Select, Switch, Typography } from 'antd';
import { useState } from 'react';

import type { Schedule } from '@dingbantongshi/local-scheduler';

import { ScheduleEditor } from './ScheduleEditor';
import { t, translateIfKey } from '../i18n';

export interface ScheduleInputVariable {
  name: string;
  type: string;
  description?: string;
  value?: unknown;
}

interface ScheduleDialogProps {
  title: string;
  schedule: Schedule;
  inputVariables?: ScheduleInputVariable[];
  inputs?: Record<string, unknown>;
  missedRunPolicy?: 'run' | 'skip';
  onSave: (
    schedule: Schedule,
    inputs?: Record<string, unknown>,
    missedRunPolicy?: 'run' | 'skip',
  ) => void;
  onClose: () => void;
}

function initialValue(variable: ScheduleInputVariable): string | number | boolean {
  if (variable.type === 'number') {
    const parsed = Number(variable.value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (variable.type === 'boolean') {
    return variable.value === true || variable.value === 'true';
  }
  if (variable.type === 'table') {
    return typeof variable.value === 'string'
      ? variable.value
      : JSON.stringify(variable.value ?? [], null, 2);
  }
  return typeof variable.value === 'string' ? variable.value : String(variable.value ?? '');
}

export function ScheduleDialog({
  title,
  schedule,
  inputVariables = [],
  inputs,
  missedRunPolicy = 'run',
  onSave,
  onClose,
}: ScheduleDialogProps) {
  const [draft, setDraft] = useState<Schedule>(schedule);
  const [values, setValues] = useState<Record<string, string | number | boolean>>(() =>
    Object.fromEntries(
      inputVariables.map((variable) => [
        variable.name,
        initialValue({
          ...variable,
          value: inputs?.[variable.name] ?? variable.value,
        }),
      ]),
    ),
  );
  const [error, setError] = useState('');
  const [missedPolicy, setMissedPolicy] = useState<'run' | 'skip'>(missedRunPolicy);
  const scheduled = ['daily', 'weekly', 'monthly', 'interval', 'cron'].includes(draft.type);

  function save(): void {
    const next: Record<string, unknown> = {};
    for (const variable of inputVariables) {
      const raw = values[variable.name];
      if (variable.type === 'number') {
        const number = Number(raw);
        if (!Number.isFinite(number)) {
          setError(t('ui.runtime.scheduleDialog.parameterMustBeANumber', { name: variable.name }));
          return;
        }
        next[variable.name] = number;
        continue;
      }
      if (variable.type === 'table') {
        if (typeof raw === 'string' && raw.trim()) {
          try {
            next[variable.name] = JSON.parse(raw);
          } catch {
            setError(
              t('ui.runtime.scheduleDialog.parameterMustBeValidJson', { name: variable.name }),
            );
            return;
          }
        } else {
          next[variable.name] = [];
        }
        continue;
      }
      next[variable.name] = raw;
    }
    setError('');
    onSave(
      draft,
      inputVariables.length > 0 ? next : undefined,
      scheduled ? missedPolicy : undefined,
    );
  }

  return (
    <Modal
      open
      width={560}
      title={t('ui.runtime.scheduleDialog.runSchedule', { title: title })}
      okText={t('ui.runtime.scheduleDialog.saveSchedule')}
      cancelText={t('ui.runtime.scheduleDialog.cancel')}
      onOk={save}
      onCancel={onClose}
      destroyOnHidden
    >
      <ScheduleEditor schedule={draft} onChange={setDraft} />
      {scheduled ? (
        <>
          <Form layout="vertical">
            <Form.Item label={t('ui.runtime.scheduleDialog.whenAScheduleIsMissed')}>
              <Select
                value={missedPolicy}
                onChange={(value) => setMissedPolicy(value as 'run' | 'skip')}
                options={[
                  {
                    value: 'run',
                    label: t('ui.runtime.scheduleDialog.runItImmediatelyAfterOpeningItNextTime'),
                  },
                  {
                    value: 'skip',
                    label: t('ui.runtime.scheduleDialog.skipThisTimeAndWaitForTheNext'),
                  },
                ]}
              />
            </Form.Item>
          </Form>
          <Typography.Paragraph type="secondary" className="hint">
            {t('ui.runtime.scheduleDialog.onlyMissedSchedulesWhileTheClientIsShut')}
          </Typography.Paragraph>
        </>
      ) : null}
      {inputVariables.length > 0 ? (
        <>
          <Typography.Title level={3} style={{ marginTop: 12 }}>
            {t('ui.runtime.scheduleDialog.automaticOperationParameters')}
          </Typography.Title>
          <Typography.Paragraph type="secondary">
            {t('ui.runtime.scheduleDialog.theseValuesAreUsedForAutomaticTriggeringOf')}
          </Typography.Paragraph>
          {error ? <Alert type="error" showIcon title={error} /> : null}
          <Form layout="vertical">
            {inputVariables.map((variable) => (
              <Form.Item
                key={variable.name}
                label={
                  <span>
                    {variable.name}
                    {variable.description ? (
                      <Typography.Text type="secondary">
                        {' '}
                        · {translateIfKey(variable.description)}
                      </Typography.Text>
                    ) : null}
                  </span>
                }
              >
                {variable.type === 'boolean' ? (
                  <Switch
                    aria-label={variable.name}
                    checked={values[variable.name] === true}
                    onChange={(checked) =>
                      setValues((current) => ({ ...current, [variable.name]: checked }))
                    }
                  />
                ) : variable.type === 'number' ? (
                  <InputNumber
                    aria-label={variable.name}
                    style={{ width: '100%' }}
                    value={Number(values[variable.name] ?? 0)}
                    onChange={(value) =>
                      setValues((current) => ({
                        ...current,
                        [variable.name]: Number(value ?? 0),
                      }))
                    }
                  />
                ) : variable.type === 'table' ? (
                  <Input.TextArea
                    aria-label={variable.name}
                    rows={4}
                    value={String(values[variable.name] ?? '')}
                    onChange={(event) =>
                      setValues((current) => ({
                        ...current,
                        [variable.name]: event.target.value,
                      }))
                    }
                  />
                ) : (
                  <Input
                    aria-label={variable.name}
                    type={variable.type === 'date' ? 'date' : 'text'}
                    value={String(values[variable.name] ?? '')}
                    onChange={(event) =>
                      setValues((current) => ({
                        ...current,
                        [variable.name]: event.target.value,
                      }))
                    }
                  />
                )}
              </Form.Item>
            ))}
          </Form>
        </>
      ) : null}
    </Modal>
  );
}
