import { AutoComplete } from 'antd';
import { useEffect, useState } from 'react';

import { t } from '../i18n';
import { loadExcelInspection, type ExcelSheetInfo } from './excelInspect';
import type { VariableOption } from './model';
import { variableOptionLabel } from './VariablePicker';

interface ExcelSheetSelectProps {
  id?: string;
  value: string;
  path: string;
  onChange: (value: string) => void;
  placeholder?: string;
  variables?: VariableOption[];
}

export function ExcelSheetSelect({
  id,
  value,
  path,
  onChange,
  placeholder,
  variables,
}: ExcelSheetSelectProps) {
  const [sheets, setSheets] = useState<ExcelSheetInfo[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    if (!path.trim()) {
      setSheets([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    void loadExcelInspection(path).then((inspection) => {
      if (!alive) return;
      setSheets(inspection.sheets);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [path]);

  return (
    <AutoComplete
      id={id}
      value={value}
      options={[
        ...(variables ?? []).map((option) => ({
          value: `{{${option.name}}}`,
          label: variableOptionLabel(option, true),
        })),
        ...sheets.map((sheet) => ({
          value: sheet.name,
          label: t('ui.designer.excelSheetSelect.sheetOption', {
            name: sheet.name,
            rows: sheet.rows,
            columns: sheet.columns,
          }),
        })),
      ]}
      onChange={onChange}
      disabled={!path.trim() && !(variables ?? []).length}
      placeholder={
        path.trim() || (variables ?? []).length > 0
          ? (placeholder ?? t('ui.designer.excelSheetSelect.chooseSheet'))
          : t('ui.designer.excelSheetSelect.chooseFileFirst')
      }
      notFoundContent={
        loading
          ? t('ui.designer.excelSheetSelect.loading')
          : path.trim()
            ? t('ui.designer.excelSheetSelect.noSheets')
            : null
      }
      filterOption={(input, option) =>
        String(option?.value ?? '')
          .toLowerCase()
          .includes(input.toLowerCase())
      }
    />
  );
}
