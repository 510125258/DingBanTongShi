import { Space, Typography } from 'antd';
import { useEffect, useState } from 'react';

import { UiButton, UiInput } from '../ui/antd';
import { t } from '../i18n';
import type { VariableOption } from './model';
import { VariableSelect } from './VariableSelect';

interface ExcelSheetsInputProps {
  value: string;
  variables: VariableOption[];
  onChange: (value: string) => void;
}

interface SheetRow {
  name: string;
  table: string;
}

function parseSheets(value: string): SheetRow[] {
  const rows = value
    .split(/[;；\n]/)
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const separator = pair.indexOf('=');
      if (separator <= 0) return null;
      return {
        name: pair.slice(0, separator).trim(),
        table: pair.slice(separator + 1).trim(),
      };
    })
    .filter((row): row is SheetRow => Boolean(row));
  return rows.length > 0 ? rows : [{ name: '', table: '' }];
}

function serializeSheets(rows: SheetRow[]): string {
  return rows
    .filter((row) => row.name.trim() && row.table.trim())
    .map((row) => `${row.name.trim()}=${row.table.trim()}`)
    .join(';');
}

export function ExcelSheetsInput({ value, variables, onChange }: ExcelSheetsInputProps) {
  const [rows, setRows] = useState<SheetRow[]>(() => parseSheets(value));

  useEffect(() => {
    setRows(parseSheets(value));
  }, [value]);

  function update(next: SheetRow[]): void {
    const safe = next.length > 0 ? next : [{ name: '', table: '' }];
    setRows(safe);
    onChange(serializeSheets(safe));
  }

  return (
    <div className="excel-sheets-input">
      <Typography.Paragraph type="secondary" className="hint">
        {t('ui.designer.excelSheetsInput.hint')}
      </Typography.Paragraph>
      {rows.map((row, index) => (
        <div className="excel-sheets-row" key={index}>
          <UiInput
            value={row.name}
            onChange={(event) => {
              const next = [...rows];
              next[index] = { ...row, name: event.target.value };
              update(next);
            }}
            placeholder={t('ui.designer.excelSheetsInput.sheetName')}
            aria-label={t('ui.designer.excelSheetsInput.sheetName')}
          />
          <VariableSelect
            value={row.table}
            options={variables}
            onChange={(nextValue) => {
              const next = [...rows];
              next[index] = { ...row, table: nextValue };
              update(next);
            }}
            placeholder={t('ui.designer.excelSheetsInput.tableVariable')}
          />
          <UiButton
            type="button"
            className="danger"
            disabled={rows.length === 1}
            onClick={() => update(rows.filter((_, rowIndex) => rowIndex !== index))}
          >
            {t('ui.designer.excelSheetsInput.remove')}
          </UiButton>
        </div>
      ))}
      <Space>
        <UiButton
          type="button"
          className="secondary"
          onClick={() => update([...rows, { name: '', table: '' }])}
        >
          {t('ui.designer.excelSheetsInput.add')}
        </UiButton>
      </Space>
    </div>
  );
}
