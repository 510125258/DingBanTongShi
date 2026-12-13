import { Alert, Form, Input, InputNumber, Modal, Switch, Typography } from 'antd';
import { useEffect, useState } from 'react';

import type { LocalTask } from './model';
import { t, translateIfKey } from '../i18n';

interface RunParametersDialogProps {
  task: LocalTask | null;
  onCancel: () => void;
  onRun: (values: Record<string, unknown>) => void;
}

interface InputVariable {
  name: string;
  type: string;
  description?: string;
  value?: unknown;
}

function initialValue(variable: InputVariable): string | number | boolean {
  if (variable.type === 'number') {
    const parsed = Number(variable.value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (variable.type === 'boolean') {
    return variable.value === true || variable.value === 'true';
  }
  if (variable.type === 'table') {
    if (typeof variable.value === 'string') {
      return variable.value;
    }
    return JSON.stringify(variable.value ?? [], null, 2);
  }
  return typeof variable.value === 'string' ? variable.value : String(variable.value ?? '');
}

export function RunParametersDialog({ task, onCancel, onRun }: RunParametersDialogProps) {
  const [values, setValues] = useState<Record<string, string | number | boolean>>({});
  const [error, setError] = useState('');

  const variables: InputVariable[] = task
    ? Object.entries(task.workflow.variables ?? {})
        .filter(([, variable]) => variable.input === true)
        .map(([name, variable]) => ({
          name,
          type: variable.type,
          description: variable.description,
          value: variable.value,
        }))
    : [];

  useEffect(() => {
    if (!task) {
      return;
    }
    setValues(
      Object.fromEntries(
        Object.entries(task.workflow.variables ?? {})
          .filter(([, variable]) => variable.input === true)
          .map(([name, variable]) => [
            name,
            initialValue({
              name,
              type: variable.type,
              description: variable.description,
              value: variable.value,
            }),
          ]),
      ),
    );
    setError('');
  }, [task]);

  function update(name: string, value: string | number | boolean): void {
    setValues((current) => ({ ...current, [name]: value }));
  }

  function submit(): void {
    const next: Record<string, unknown> = {};
    for (const variable of variables) {
      const raw = values[variable.name];
      if (variable.type === 'number') {
        const number = Number(raw);
        if (!Number.isFinite(number)) {
          setError(
            t('ui.runtime.runParametersDialog.parameterMustBeANumber', { name: variable.name }),
          );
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
              t('ui.runtime.runParametersDialog.parameterMustBeValidJson', { name: variable.name }),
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
    onRun(next);
  }

  return (
    <Modal
      open={task !== null}
      width={560}
      title={
        task
          ? t('ui.runtime.runParametersDialog.runParameters', { name: task.name })
          : t('ui.runtime.runParametersDialog.operatingParameters')
      }
      okText={t('ui.runtime.runParametersDialog.startRunning')}
      cancelText={t('ui.runtime.runParametersDialog.cancel')}
      onOk={submit}
      onCancel={onCancel}
      destroyOnHidden
    >
      <Typography.Paragraph type="secondary">
        {t('ui.runtime.runParametersDialog.theseVariablesAreMarkedAsFillBeforeRunning')}
      </Typography.Paragraph>
      {error ? <Alert type="error" showIcon title={error} /> : null}
      <Form layout="vertical">
        {variables.map((variable) => (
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
                checked={values[variable.name] === true}
                onChange={(checked) => update(variable.name, checked)}
                aria-label={variable.name}
              />
            ) : variable.type === 'number' ? (
              <InputNumber
                style={{ width: '100%' }}
                value={Number(values[variable.name] ?? 0)}
                onChange={(value) => update(variable.name, Number(value ?? 0))}
                aria-label={variable.name}
              />
            ) : variable.type === 'table' ? (
              <Input.TextArea
                rows={4}
                value={String(values[variable.name] ?? '')}
                onChange={(event) => update(variable.name, event.target.value)}
                aria-label={variable.name}
              />
            ) : (
              <Input
                type={variable.type === 'date' ? 'date' : 'text'}
                value={String(values[variable.name] ?? '')}
                onChange={(event) => update(variable.name, event.target.value)}
                aria-label={variable.name}
              />
            )}
          </Form.Item>
        ))}
      </Form>
    </Modal>
  );
}
