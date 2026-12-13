import { Select, Space, Typography } from 'antd';
import { useState } from 'react';

import { t } from '../i18n';
import type { VariableOption } from './model';

export function variableTypeLabel(type: string): string {
  switch (type) {
    case 'table':
      return t('ui.designer.variablePicker.types.table');
    case 'string':
      return t('ui.designer.variablePicker.types.string');
    case 'number':
      return t('ui.designer.variablePicker.types.number');
    case 'boolean':
      return t('ui.designer.variablePicker.types.boolean');
    case 'date':
      return t('ui.designer.variablePicker.types.date');
    case 'object':
      return t('ui.designer.variablePicker.types.object');
    case 'array':
      return t('ui.designer.variablePicker.types.array');
    case 'unknown':
      return t('ui.designer.variablePicker.types.unknown');
    default:
      return type;
  }
}

export function variableSourceLabel(source: VariableOption['source']): string {
  switch (source) {
    case 'draft':
      return t('ui.designer.variablePicker.sources.draft');
    case 'step':
      return t('ui.designer.variablePicker.sources.step');
    case 'runtime':
      return t('ui.designer.variablePicker.sources.runtime');
    default:
      return source;
  }
}

export function variableOptionLabel(option: VariableOption, includeSource = false): string {
  const parts = [`{{${option.name}}}`];
  if (option.alias?.trim()) parts.push(option.alias.trim());
  parts.push(variableTypeLabel(option.type));
  if (includeSource) parts.push(variableSourceLabel(option.source));
  return parts.join(' · ');
}

interface VariablePickerProps {
  options: VariableOption[];
  onInsert: (value: string) => void;
  compact?: boolean;
  /** Keep the control visible (disabled) when no variables are available yet. */
  showWhenEmpty?: boolean;
}

export function VariablePicker({ options, onInsert, compact, showWhenEmpty }: VariablePickerProps) {
  const [resetKey, setResetKey] = useState(0);
  if (options.length === 0 && !showWhenEmpty) return null;
  const empty = options.length === 0;
  const insert = (value: string) => {
    if (!value) return;
    onInsert(value);
    setResetKey((key) => key + 1);
  };
  if (compact) {
    return (
      <Select
        key={resetKey}
        size="small"
        showSearch
        disabled={empty}
        value={undefined}
        placeholder={t('ui.designer.variablePicker.insert')}
        optionFilterProp="label"
        popupMatchSelectWidth={false}
        style={{ width: 120, flex: 'none' }}
        options={options.map((option) => ({
          value: `{{${option.name}}}`,
          label: variableOptionLabel(option, true),
        }))}
        onChange={insert}
      />
    );
  }
  return (
    <Space size={6} style={{ marginTop: 6 }}>
      <Typography.Text type="secondary">{t('ui.designer.variablePicker.insert')}</Typography.Text>
      <Select
        key={resetKey}
        size="small"
        showSearch
        disabled={empty}
        value={undefined}
        placeholder={t('ui.designer.variablePicker.placeholder')}
        optionFilterProp="label"
        popupMatchSelectWidth={false}
        style={{ minWidth: 220 }}
        options={options.map((option) => ({
          value: `{{${option.name}}}`,
          label: variableOptionLabel(option, true),
        }))}
        onChange={insert}
      />
    </Space>
  );
}
