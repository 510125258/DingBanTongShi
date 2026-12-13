import { Alert, App as AntdApp, Drawer, Select, Space, Tag, Typography } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { UiButton, UiInput } from '../ui/antd';
import { useState } from 'react';

import {
  draftVariableOptions,
  type DraftVariable,
  type VariableOption,
  type WorkflowDraft,
} from './model';
import { t } from '../i18n';
import { variableSourceLabel, variableTypeLabel } from './VariablePicker';
import type { VariableAnalysis, VariableIssueKind } from './variableAnalysis';

interface VariablesPanelProps {
  open: boolean;
  draft: WorkflowDraft;
  runtimeVariables?: Record<string, unknown> | null;
  analysis?: VariableAnalysis;
  variables: Record<string, DraftVariable>;
  onChange: (variables: Record<string, DraftVariable>) => void;
  onJump?: (stepId: string) => void;
  onClose: () => void;
}

const TYPES: Array<DraftVariable['type']> = ['string', 'number', 'boolean', 'date', 'table'];

function issueKindLabel(kind: VariableIssueKind): string {
  switch (kind) {
    case 'undefined':
      return t('ui.designer.variableAnalysis.kinds.undefined');
    case 'unused':
      return t('ui.designer.variableAnalysis.kinds.unused');
    case 'type':
      return t('ui.designer.variableAnalysis.kinds.type');
    default:
      return kind;
  }
}

function valueSummary(value: unknown): string {
  if (Array.isArray(value)) {
    if (value.every((row) => Array.isArray(row))) {
      const rows = Math.max(value.length - 1, 0);
      const columns = value.reduce(
        (max, row) => Math.max(max, Array.isArray(row) ? row.length : 0),
        0,
      );
      return t('ui.designer.variablesPanel.tableSummary', { rows, columns });
    }
    return t('ui.designer.variablesPanel.arraySummary', { count: value.length });
  }
  if (value === null || value === undefined) return '';
  const text = String(value);
  return text.length > 48 ? `${text.slice(0, 48)}…` : text;
}

export function VariablesPanel({
  open,
  draft,
  runtimeVariables,
  analysis,
  variables,
  onChange,
  onJump,
  onClose,
}: VariablesPanelProps) {
  const [name, setName] = useState('');
  const [type, setType] = useState<DraftVariable['type']>('string');
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const { message } = AntdApp.useApp();

  const entries = Object.entries(variables);
  const options = draftVariableOptions(draft, undefined, runtimeVariables);
  const stepOptions = options.filter((option) => option.source === 'step');
  const runtimeOptions = options.filter((option) => option.source === 'runtime');
  const total = entries.length + stepOptions.length + runtimeOptions.length;

  function update(nextName: string, patch: Partial<DraftVariable>): void {
    onChange({
      ...variables,
      [nextName]: { ...variables[nextName]!, ...patch },
    });
  }

  function add(): void {
    const nextName = name.trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(nextName)) {
      setError(t('ui.designer.variablesPanel.variableNamesCanOnlyContainLettersNumbersAnd'));
      return;
    }
    if (variables[nextName]) {
      setError(t('ui.designer.variablesPanel.variableNameAlreadyExists'));
      return;
    }
    onChange({
      ...variables,
      [nextName]: { type, value, description: '' },
    });
    setName('');
    setValue('');
    setError('');
  }

  async function copyVariable(variableName: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(`{{${variableName}}}`);
      message.success(t('ui.designer.variablesPanel.copied', { name: variableName }));
    } catch {
      message.error(t('ui.designer.variablesPanel.copyFailed'));
    }
  }

  function renderReadonlyRow(option: VariableOption): JSX.Element {
    const summary = valueSummary(runtimeVariables?.[option.name]);
    const source = option.description ?? variableSourceLabel(option.source);
    const consumers = analysis?.lineage[option.name]?.consumers ?? [];
    const usage = consumers.length
      ? `${t('ui.designer.variablesPanel.usedBy')} ${consumers.join('、')}`
      : '';
    const detail = [source, summary, usage].filter(Boolean).join(' · ');
    return (
      <div className="variable-readonly-row" key={`${option.source}:${option.name}`}>
        <Space size={6} className="variable-name">
          <Typography.Text code title={`{{${option.name}}}`}>
            {`{{${option.name}}}`}
          </Typography.Text>
          <Tag>{variableTypeLabel(option.type)}</Tag>
        </Space>
        <span className="variable-source" title={detail}>
          {detail}
        </span>
        <UiButton
          type="button"
          className="secondary small"
          onClick={() => void copyVariable(option.name)}
        >
          {t('ui.designer.variablesPanel.copy')}
        </UiButton>
      </div>
    );
  }

  return (
    <Drawer
      open={open}
      width={620}
      title={t('ui.designer.variablesPanel.libraryTitle', { count: total })}
      onClose={onClose}
      destroyOnHidden
      className="variables-drawer"
    >
      {analysis ? (
        <div className="variables-section variables-analysis">
          <div className="variables-section-title">
            <Typography.Title level={5} style={{ margin: 0 }}>
              {t('ui.designer.variableAnalysis.title')}
            </Typography.Title>
            <Tag color={analysis.issues.length > 0 ? 'orange' : 'green'}>
              {analysis.issues.length}
            </Tag>
          </div>
          {analysis.issues.length === 0 ? (
            <Typography.Text type="secondary">
              {t('ui.designer.variableAnalysis.ok')}
            </Typography.Text>
          ) : (
            <>
              <div className="variables-list">
                {analysis.issues.map((issue, index) => (
                  <div
                    className="variable-issue-row"
                    key={`${issue.kind}:${issue.variable}:${issue.stepId ?? ''}:${index}`}
                  >
                    <Tag
                      color={
                        issue.kind === 'undefined'
                          ? 'red'
                          : issue.kind === 'type'
                            ? 'orange'
                            : 'default'
                      }
                    >
                      {issueKindLabel(issue.kind)}
                    </Tag>
                    <span className="variable-issue-message">{issue.message}</span>
                    {issue.stepId && onJump ? (
                      <UiButton
                        type="button"
                        className="secondary small"
                        onClick={() => onJump(issue.stepId!)}
                      >
                        {t('ui.designer.variableAnalysis.locate')}
                      </UiButton>
                    ) : null}
                  </div>
                ))}
              </div>
              <Typography.Text type="secondary" className="hint">
                {t('ui.designer.variableAnalysis.approximate')}
              </Typography.Text>
            </>
          )}
        </div>
      ) : null}

      <div className="variables-section">
        <div className="variables-section-title">
          <Typography.Title level={5} style={{ margin: 0 }}>
            {t('ui.designer.variablesPanel.declaredTitle')}
          </Typography.Title>
          <Tag>{entries.length}</Tag>
        </div>
        {entries.length > 0 ? (
          <div className="variables-list">
            {entries.map(([variableName, variable]) => (
              <div key={variableName} className="variable-row">
                <Space size={6} className="variable-name">
                  <Typography.Text code title={variableName}>
                    {variableName}
                  </Typography.Text>
                  <Tag>{variableTypeLabel(variable.type)}</Tag>
                </Space>
                <UiInput
                  className="variable-alias"
                  value={variable.alias ?? ''}
                  onChange={(event) => update(variableName, { alias: event.target.value })}
                  placeholder={t('ui.designer.variablesPanel.aliasOptional')}
                  aria-label={t('ui.designer.variablesPanel.alias')}
                />
                <UiInput
                  value={variable.value ?? ''}
                  onChange={(event) => update(variableName, { value: event.target.value })}
                  aria-label={t('ui.designer.variablesPanel.value')}
                />
                <UiButton
                  type="button"
                  className="danger"
                  onClick={() => {
                    const next = { ...variables };
                    delete next[variableName];
                    onChange(next);
                  }}
                >
                  {t('ui.designer.variablesPanel.delete')}
                </UiButton>
              </div>
            ))}
          </div>
        ) : null}

        <div className="variables-add">
          <div className="variables-fields">
            <UiInput
              className="text-input"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('ui.designer.variablesPanel.variableNameForExampleToday')}
              aria-label={t('ui.designer.variablesPanel.variableName')}
            />
            <Select
              value={type}
              onChange={(next) => setType(next as DraftVariable['type'])}
              options={TYPES.map((item) => ({
                value: item,
                label: variableTypeLabel(item),
              }))}
              aria-label={t('ui.designer.variablesPanel.variableType')}
            />
            <UiInput
              className="text-input"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder={t('ui.designer.variablesPanel.initialValueOptional')}
              aria-label={t('ui.designer.variablesPanel.variableInitialValue')}
            />
            <UiButton type="button" className="primary" icon={<PlusOutlined />} onClick={add}>
              {t('ui.designer.variablesPanel.addVariables')}
            </UiButton>
          </div>
        </div>
        {error ? <Alert type="error" showIcon title={error} /> : null}
      </div>

      <div className="variables-section">
        <div className="variables-section-title">
          <Typography.Title level={5} style={{ margin: 0 }}>
            {t('ui.designer.variablesPanel.stepOutputsTitle')}
          </Typography.Title>
          <Tag>{stepOptions.length}</Tag>
        </div>
        {stepOptions.length === 0 ? (
          <Typography.Text type="secondary">
            {t('ui.designer.variablesPanel.noStepOutputs')}
          </Typography.Text>
        ) : (
          <div className="variables-list">{stepOptions.map(renderReadonlyRow)}</div>
        )}
      </div>

      <div className="variables-section">
        <div className="variables-section-title">
          <Typography.Title level={5} style={{ margin: 0 }}>
            {t('ui.designer.variablesPanel.runtimeTitle')}
          </Typography.Title>
          <Tag>{runtimeOptions.length}</Tag>
        </div>
        {runtimeOptions.length === 0 ? (
          <Typography.Text type="secondary">
            {runtimeVariables && Object.keys(runtimeVariables).length > 0
              ? t('ui.designer.variablesPanel.runtimeOutputsShownAbove')
              : t('ui.designer.variablesPanel.noRuntimeVariables')}
          </Typography.Text>
        ) : (
          <div className="variables-list">{runtimeOptions.map(renderReadonlyRow)}</div>
        )}
      </div>
    </Drawer>
  );
}
