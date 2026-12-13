import { AutoComplete } from 'antd';
import { useEffect, useState } from 'react';
import { t } from '../i18n';

interface MemberDepartmentEditorProps {
  department?: string;
  disabled?: boolean;
  suggestions: string[];
  onSave: (department: string) => void;
}

export function MemberDepartmentEditor({
  department,
  disabled,
  suggestions,
  onSave,
}: MemberDepartmentEditorProps) {
  const [value, setValue] = useState(department ?? '');
  useEffect(() => {
    setValue(department ?? '');
  }, [department]);
  return (
    <AutoComplete
      size="small"
      value={value}
      disabled={disabled}
      placeholder={t('ui.runtime.memberDepartmentEditor.notAllocated')}
      style={{ width: 130 }}
      options={suggestions.map((item) => ({ value: item, label: item }))}
      onChange={(next) => setValue(next ?? '')}
      onBlur={() => {
        if (value.trim() !== (department ?? '')) {
          onSave(value.trim());
        }
      }}
    />
  );
}
