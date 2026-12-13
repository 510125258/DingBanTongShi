import { AutoComplete } from 'antd';

import { t } from '../i18n';
import type { VariableOption } from './model';
import { variableOptionLabel } from './VariablePicker';

interface VariableSelectProps {
  id?: string;
  value: string;
  options: VariableOption[];
  onChange: (value: string) => void;
  placeholder?: string;
}

/**
 * A single-line editable combobox for table-source fields. Users can type or
 * paste any expression and still pick a produced table variable from the list.
 */
export function VariableSelect({ id, value, options, onChange, placeholder }: VariableSelectProps) {
  return (
    <AutoComplete
      id={id}
      value={value}
      allowClear
      options={options.map((option) => ({
        value: `{{${option.name}}}`,
        label: variableOptionLabel(option, true),
      }))}
      onChange={(next: string) => onChange(next)}
      placeholder={placeholder ?? t('ui.designer.variableSelect.chooseTableVariable')}
      notFoundContent={
        options.length === 0 ? t('ui.designer.variableSelect.noTableVariables') : undefined
      }
      filterOption={(input, option) => {
        const label = typeof option?.label === 'string' ? option.label : '';
        return `${String(option?.value ?? '')} ${label}`
          .toLowerCase()
          .includes(input.toLowerCase());
      }}
      style={{ width: '100%' }}
    />
  );
}
