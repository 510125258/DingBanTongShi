import { AutoComplete, Typography } from 'antd';
import { useEffect, useState } from 'react';

import { UiButton, UiInput } from '../ui/antd';
import { t } from '../i18n';
import type { VariableOption } from './model';
import { variableOptionLabel } from './VariablePicker';

interface SubflowIoEditorProps {
  value: string;
  options: VariableOption[];
  onChange: (value: string) => void;
}

interface InputRow {
  key: string;
  value: string;
}

export function parseSubflowIo(value: string): {
  inputs: InputRow[];
  outputs: string[];
} {
  const separator = value.indexOf('|');
  const inputsText = separator >= 0 ? value.slice(0, separator) : value.includes('=') ? value : '';
  const outputsText =
    separator >= 0 ? value.slice(separator + 1) : value.includes('=') ? '' : value;
  const inputs = inputsText
    .split('&')
    .map((pair) => {
      const equals = pair.indexOf('=');
      if (equals <= 0) return null;
      return {
        key: pair.slice(0, equals).trim(),
        value: pair.slice(equals + 1).trim(),
      };
    })
    .filter((row): row is InputRow => Boolean(row));
  const outputs = outputsText
    .split(/[\n,，;；]/)
    .map((name) => name.trim())
    .filter(Boolean);
  return { inputs, outputs };
}

export function serializeSubflowIo(inputs: InputRow[], outputs: string[]): string {
  const inputText = inputs
    .filter((row) => row.key.trim())
    .map((row) => `${row.key.trim()}=${row.value.trim()}`)
    .join('&');
  const outputText = outputs
    .map((name) => name.trim())
    .filter(Boolean)
    .join(',');
  if (inputText && outputText) return `${inputText}|${outputText}`;
  return inputText || outputText;
}

export function SubflowIoEditor({ value, options, onChange }: SubflowIoEditorProps) {
  const [inputs, setInputs] = useState<InputRow[]>(() => parseSubflowIo(value).inputs);
  const [outputs, setOutputs] = useState<string[]>(() => parseSubflowIo(value).outputs);

  useEffect(() => {
    const parsed = parseSubflowIo(value);
    setInputs(parsed.inputs);
    setOutputs(parsed.outputs);
  }, [value]);

  function update(nextInputs: InputRow[], nextOutputs: string[]): void {
    setInputs(nextInputs);
    setOutputs(nextOutputs);
    onChange(serializeSubflowIo(nextInputs, nextOutputs));
  }

  const variableOptions = options.map((option) => ({
    value: `{{${option.name}}}`,
    label: variableOptionLabel(option, true),
  }));

  return (
    <div className="subflow-io-editor">
      <Typography.Paragraph type="secondary" className="hint">
        {t('ui.designer.subflowIo.hint')}
      </Typography.Paragraph>

      <Typography.Text strong>{t('ui.designer.subflowIo.inputs')}</Typography.Text>
      {inputs.map((row, index) => (
        <div className="subflow-io-row" key={`input-${index}`}>
          <UiInput
            value={row.key}
            onChange={(event) => {
              const next = [...inputs];
              next[index] = { ...row, key: event.target.value };
              update(next, outputs);
            }}
            placeholder={t('ui.designer.subflowIo.key')}
          />
          <AutoComplete
            value={row.value}
            options={variableOptions}
            onChange={(nextValue: string) => {
              const next = [...inputs];
              next[index] = { ...row, value: nextValue };
              update(next, outputs);
            }}
            placeholder={t('ui.designer.subflowIo.value')}
            filterOption={(input, option) => {
              const label = typeof option?.label === 'string' ? option.label : '';
              return `${String(option?.value ?? '')} ${label}`
                .toLowerCase()
                .includes(input.toLowerCase());
            }}
            style={{ flex: '1 1 180px', minWidth: 0 }}
          />
          <UiButton
            type="button"
            className="danger small"
            onClick={() =>
              update(
                inputs.filter((_, rowIndex) => rowIndex !== index),
                outputs,
              )
            }
          >
            {t('ui.designer.subflowIo.remove')}
          </UiButton>
        </div>
      ))}
      <div>
        <UiButton
          type="button"
          className="secondary small"
          onClick={() => update([...inputs, { key: '', value: '' }], outputs)}
        >
          {t('ui.designer.subflowIo.addInput')}
        </UiButton>
      </div>

      <Typography.Text strong>{t('ui.designer.subflowIo.outputs')}</Typography.Text>
      {outputs.map((name, index) => (
        <div className="subflow-io-row" key={`output-${index}`}>
          <UiInput
            value={name}
            onChange={(event) => {
              const next = [...outputs];
              next[index] = event.target.value;
              update(inputs, next);
            }}
            placeholder={t('ui.designer.subflowIo.outputName')}
          />
          <UiButton
            type="button"
            className="danger small"
            onClick={() =>
              update(
                inputs,
                outputs.filter((_, rowIndex) => rowIndex !== index),
              )
            }
          >
            {t('ui.designer.subflowIo.remove')}
          </UiButton>
        </div>
      ))}
      <div>
        <UiButton
          type="button"
          className="secondary small"
          onClick={() => update(inputs, [...outputs, ''])}
        >
          {t('ui.designer.subflowIo.addOutput')}
        </UiButton>
      </div>
    </div>
  );
}
