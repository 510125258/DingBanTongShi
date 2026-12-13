import { DeleteOutlined } from '@ant-design/icons';
import { useEffect, useRef, useState } from 'react';

import { UiButton, UiTextArea } from '../ui/antd';
import { t } from '../i18n';

interface KeyValueRow {
  key: string;
  value: string;
}

function emptyRow(): KeyValueRow {
  return { key: '', value: '' };
}

export function parseKeyValueLines(value: string): KeyValueRow[] {
  const rows = value
    .split(/\r?\n/)
    .map((line) => {
      const separator = line.indexOf('=');
      if (separator <= 0) return null;
      return {
        key: line.slice(0, separator).trim(),
        value: line.slice(separator + 1).trim(),
      };
    })
    .filter((row): row is KeyValueRow => Boolean(row && row.key));
  return rows.length > 0 ? rows : [emptyRow()];
}

export function serializeKeyValueLines(rows: KeyValueRow[]): string {
  return rows
    .filter((row) => row.key.trim())
    .map((row) => `${row.key.trim()}=${row.value.trim()}`)
    .join('\n');
}

interface KeyValueLinesEditorProps {
  value: string;
  onChange: (value: string) => void;
}

/** Line-based key=value editor for composite parameters such as Intent extras. */
export function KeyValueLinesEditor({ value, onChange }: KeyValueLinesEditorProps) {
  const [rows, setRows] = useState<KeyValueRow[]>(() => parseKeyValueLines(value));
  const lastCommitted = useRef<string | null>(null);

  useEffect(() => {
    if (lastCommitted.current === value) {
      lastCommitted.current = null;
      return;
    }
    setRows(parseKeyValueLines(value));
  }, [value]);

  function update(next: KeyValueRow[]): void {
    const safe = next.length > 0 ? next : [emptyRow()];
    const serialized = serializeKeyValueLines(safe);
    lastCommitted.current = serialized;
    setRows(safe);
    onChange(serialized);
  }

  return (
    <div className="key-value-editor">
      {rows.map((row, index) => {
        const emptyOnly = rows.length === 1 && !row.key.trim() && !row.value.trim();
        return (
          <div className="key-value-row" key={index}>
            <UiTextArea
              className="key-value-key"
              rows={1}
              value={row.key}
              onChange={(event) =>
                update(
                  rows.map((item, rowIndex) =>
                    rowIndex === index ? { ...item, key: event.target.value } : item,
                  ),
                )
              }
              placeholder={t('ui.designer.keyValueEditor.key')}
            />
            <UiTextArea
              className="key-value-value"
              rows={1}
              value={row.value}
              onChange={(event) =>
                update(
                  rows.map((item, rowIndex) =>
                    rowIndex === index ? { ...item, value: event.target.value } : item,
                  ),
                )
              }
              placeholder={t('ui.designer.keyValueEditor.value')}
            />
            {emptyOnly ? null : (
              <UiButton
                type="button"
                className="text danger icon-button"
                aria-label={t('ui.designer.keyValueEditor.remove')}
                onClick={() => update(rows.filter((_, rowIndex) => rowIndex !== index))}
              >
                <DeleteOutlined />
              </UiButton>
            )}
          </div>
        );
      })}
      <UiButton
        type="button"
        className="dashed key-value-add"
        block
        onClick={() => update([...rows, emptyRow()])}
      >
        {t('ui.designer.keyValueEditor.add')}
      </UiButton>
    </div>
  );
}
