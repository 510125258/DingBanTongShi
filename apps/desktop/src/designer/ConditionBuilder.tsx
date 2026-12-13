import { AutoComplete, Select, Space, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';

import { UiButton } from '../ui/antd';
import { t } from '../i18n';
import type { VariableOption } from './model';
import { variableOptionLabel } from './VariablePicker';

export interface ConditionRow {
  variable: string;
  operator: string;
  value: string;
  logic: '&&' | '||';
}

const OPERATORS = [
  '==',
  '!=',
  '>',
  '>=',
  '<',
  '<=',
  'contains',
  'startsWith',
  'endsWith',
  'empty',
  'notEmpty',
] as const;

function operatorLabel(operator: string): string {
  switch (operator) {
    case '==':
      return t('ui.designer.conditionBuilder.equals');
    case '!=':
      return t('ui.designer.conditionBuilder.notEquals');
    case '>':
      return t('ui.designer.conditionBuilder.gt');
    case '>=':
      return t('ui.designer.conditionBuilder.gte');
    case '<':
      return t('ui.designer.conditionBuilder.lt');
    case '<=':
      return t('ui.designer.conditionBuilder.lte');
    case 'contains':
      return t('ui.designer.conditionBuilder.contains');
    case 'startsWith':
      return t('ui.designer.conditionBuilder.startsWith');
    case 'endsWith':
      return t('ui.designer.conditionBuilder.endsWith');
    case 'empty':
      return t('ui.designer.conditionBuilder.empty');
    case 'notEmpty':
      return t('ui.designer.conditionBuilder.notEmpty');
    default:
      return operator;
  }
}

function variableExpression(variable: string): string {
  const trimmed = variable.trim();
  if (!trimmed) return '{{value}}';
  if (/^\{\{[^{}]+\}\}$/.test(trimmed)) return trimmed;
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed)) return `{{${trimmed}}}`;
  return trimmed;
}

function valueExpression(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '""';
  if (/^\{\{[^{}]+\}\}$/.test(trimmed)) return trimmed;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return trimmed;
  if (trimmed === 'true' || trimmed === 'false') return trimmed;
  return JSON.stringify(trimmed);
}

function rowExpression(row: ConditionRow): string {
  const variable = variableExpression(row.variable);
  if (row.operator === 'empty') return `${variable} == ""`;
  if (row.operator === 'notEmpty') return `${variable} != ""`;
  return `${variable} ${row.operator} ${valueExpression(row.value)}`;
}

export function serializeConditionRows(rows: ConditionRow[]): string {
  return rows
    .filter((row) => row.variable.trim())
    .map((row, index) => {
      const expression = rowExpression(row);
      return index === 0 ? expression : `${row.logic} ${expression}`;
    })
    .join(' ');
}

function splitLogic(expression: string): { parts: string[]; logics: Array<'&&' | '||'> } | null {
  const parts: string[] = [];
  const logics: Array<'&&' | '||'> = [];
  let current = '';
  let quote = '';
  let escaped = false;
  for (let index = 0; index < expression.length; index += 1) {
    const char = expression[index]!;
    if (quote) {
      current += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === '(' || char === ')') return null;
    if ((char === '&' || char === '|') && expression[index + 1] === char) {
      parts.push(current.trim());
      logics.push(char === '&' ? '&&' : '||');
      current = '';
      index += 1;
      continue;
    }
    current += char;
  }
  if (quote) return null;
  parts.push(current.trim());
  return { parts, logics };
}

const SIMPLE_CONDITION =
  /^(\{\{[A-Za-z_][A-Za-z0-9_]*\}\})\s*(==|!=|>=|<=|>|<|contains|startsWith|endsWith)\s*(.+)$/;

export function parseConditionExpression(value: string): ConditionRow[] | null {
  const text = value.trim();
  if (!text) return [];
  const split = splitLogic(text);
  if (!split) return null;
  const rows: ConditionRow[] = [];
  for (let index = 0; index < split.parts.length; index += 1) {
    const match = SIMPLE_CONDITION.exec(split.parts[index]!);
    if (!match) return null;
    const variable = match[1]!;
    let operator = match[2]!;
    const rawValue = match[3]!.trim();
    let conditionValue = rawValue;
    if (operator === '==' && (rawValue === '""' || rawValue === "''")) {
      operator = 'empty';
      conditionValue = '';
    } else if (operator === '!=' && (rawValue === '""' || rawValue === "''")) {
      operator = 'notEmpty';
      conditionValue = '';
    } else if (
      (rawValue.startsWith('"') && rawValue.endsWith('"')) ||
      (rawValue.startsWith("'") && rawValue.endsWith("'"))
    ) {
      try {
        conditionValue = rawValue.startsWith('"')
          ? (JSON.parse(rawValue) as string)
          : rawValue.slice(1, -1);
      } catch {
        conditionValue = rawValue.slice(1, -1);
      }
    }
    rows.push({
      variable,
      operator,
      value: conditionValue,
      logic: index === 0 ? '&&' : split.logics[index - 1]!,
    });
  }
  return rows;
}

interface ConditionBuilderProps {
  value: string;
  options: VariableOption[];
  onChange: (value: string) => void;
  placeholder?: string;
}

export function ConditionBuilder({ value, options, onChange, placeholder }: ConditionBuilderProps) {
  const parsed = useMemo(() => parseConditionExpression(value), [value]);
  const [manual, setManual] = useState(parsed === null);
  const [rows, setRows] = useState<ConditionRow[]>(() => parsed ?? []);

  useEffect(() => {
    if (parsed === null) {
      setManual(true);
      return;
    }
    setRows(parsed);
  }, [parsed]);

  const variableOptions = options.map((option) => ({
    value: `{{${option.name}}}`,
    label: variableOptionLabel(option, true),
  }));

  function update(next: ConditionRow[]): void {
    setRows(next);
    onChange(serializeConditionRows(next));
  }

  function updateRow(index: number, patch: Partial<ConditionRow>): void {
    update(rows.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)));
  }

  if (manual) {
    return (
      <div className="condition-builder condition-builder-manual">
        <AutoComplete
          value={value}
          options={variableOptions}
          onChange={(next: string) => onChange(next)}
          placeholder={placeholder}
          filterOption={(input, option) => {
            const label = typeof option?.label === 'string' ? option.label : '';
            return `${String(option?.value ?? '')} ${label}`
              .toLowerCase()
              .includes(input.toLowerCase());
          }}
          style={{ width: '100%' }}
        />
        {parsed ? (
          <UiButton type="button" className="secondary small" onClick={() => setManual(false)}>
            {t('ui.designer.conditionBuilder.visual')}
          </UiButton>
        ) : (
          <Typography.Text type="secondary">
            {t('ui.designer.conditionBuilder.complexExpression')}
          </Typography.Text>
        )}
      </div>
    );
  }

  return (
    <div className="condition-builder">
      {rows.map((row, index) => (
        <div className="condition-row" key={index}>
          {index > 0 ? (
            <Select
              value={row.logic}
              options={[
                { value: '&&', label: t('ui.designer.conditionBuilder.and') },
                { value: '||', label: t('ui.designer.conditionBuilder.or') },
              ]}
              onChange={(next) => updateRow(index, { logic: next as '&&' | '||' })}
              style={{ width: 76 }}
            />
          ) : null}
          <AutoComplete
            className="condition-variable"
            value={row.variable}
            options={variableOptions}
            onChange={(next: string) => updateRow(index, { variable: next })}
            placeholder={t('ui.designer.conditionBuilder.variablePlaceholder')}
            filterOption={(input, option) => {
              const label = typeof option?.label === 'string' ? option.label : '';
              return `${String(option?.value ?? '')} ${label}`
                .toLowerCase()
                .includes(input.toLowerCase());
            }}
            style={{ flex: '1 1 180px', minWidth: 140 }}
          />
          <Select
            value={row.operator}
            options={OPERATORS.map((operator) => ({
              value: operator,
              label: operatorLabel(operator),
            }))}
            onChange={(next) => updateRow(index, { operator: next })}
            style={{ width: 120 }}
          />
          {row.operator === 'empty' || row.operator === 'notEmpty' ? null : (
            <AutoComplete
              className="condition-value"
              value={row.value}
              options={variableOptions}
              onChange={(next: string) => updateRow(index, { value: next })}
              placeholder={t('ui.designer.conditionBuilder.valuePlaceholder')}
              filterOption={(input, option) => {
                const label = typeof option?.label === 'string' ? option.label : '';
                return `${String(option?.value ?? '')} ${label}`
                  .toLowerCase()
                  .includes(input.toLowerCase());
              }}
              style={{ flex: '1 1 140px', minWidth: 100 }}
            />
          )}
          <UiButton
            type="button"
            className="danger small"
            onClick={() => update(rows.filter((_, rowIndex) => rowIndex !== index))}
          >
            {t('ui.designer.conditionBuilder.remove')}
          </UiButton>
        </div>
      ))}
      <Space wrap>
        <UiButton
          type="button"
          className="secondary small"
          onClick={() =>
            update([
              ...rows,
              {
                variable: options[0] ? `{{${options[0].name}}}` : '{{value}}',
                operator: '==',
                value: '',
                logic: '&&',
              },
            ])
          }
        >
          {t('ui.designer.conditionBuilder.add')}
        </UiButton>
        <UiButton type="button" className="secondary small" onClick={() => setManual(true)}>
          {t('ui.designer.conditionBuilder.manual')}
        </UiButton>
      </Space>
      <div className="condition-preview">
        <Typography.Text type="secondary">
          {t('ui.designer.conditionBuilder.preview')}
        </Typography.Text>{' '}
        <Typography.Text code>
          {serializeConditionRows(rows) || t('ui.designer.conditionBuilder.emptyExpression')}
        </Typography.Text>
      </div>
    </div>
  );
}
