import { DeleteOutlined } from '@ant-design/icons';
import { Select, Typography } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';

import { UiButton, UiTextArea } from '../ui/antd';
import { t } from '../i18n';

type JsonValueType = 'string' | 'number' | 'boolean' | 'null';

interface JsonPair {
  key: string;
  value: string;
  type: JsonValueType;
}

interface JsonObjectState {
  raw: boolean;
  rows: JsonPair[];
  rawText: string;
  valid: boolean;
  /** A raw JSON object simple enough to turn back into key/value rows. */
  pairable: boolean;
}

function pairValueType(value: unknown): JsonValueType {
  if (value === null) return 'null';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  return 'string';
}

function isVariableReference(text: string): boolean {
  return /^\{\{[^}]+\}\}$/.test(text.trim());
}

function emptyRow(): JsonPair {
  return { key: '', value: '', type: 'string' };
}

function parseObject(value: string): JsonObjectState {
  const text = value.trim();
  if (!text) {
    return { raw: false, rows: [emptyRow()], rawText: '', valid: true, pairable: true };
  }
  if (isVariableReference(text)) {
    return { raw: true, rows: [], rawText: value, valid: true, pairable: false };
  }
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>);
      const simple = entries.every(([, item]) => item === null || typeof item !== 'object');
      if (simple) {
        return {
          raw: false,
          rows: entries.map(([key, item]) => ({
            key,
            value: item === null ? '' : String(item),
            type: pairValueType(item),
          })),
          rawText: text,
          valid: true,
          pairable: true,
        };
      }
    }
    return {
      raw: true,
      rows: [],
      rawText: JSON.stringify(parsed, null, 2),
      valid: true,
      pairable: false,
    };
  } catch {
    return { raw: true, rows: [], rawText: value, valid: false, pairable: false };
  }
}

function serializeRows(rows: JsonPair[]): string {
  const payload: Record<string, unknown> = {};
  for (const row of rows) {
    const key = row.key.trim();
    if (!key) continue;
    if (row.type === 'null') {
      payload[key] = null;
    } else if (row.type === 'boolean') {
      payload[key] = row.value === 'true';
    } else if (row.type === 'number' && !row.value.includes('{{')) {
      const parsed = Number(row.value);
      payload[key] = Number.isFinite(parsed) ? parsed : row.value;
    } else {
      payload[key] = row.value;
    }
  }
  return Object.keys(payload).length > 0 ? JSON.stringify(payload) : '';
}

function validJson(text: string): boolean {
  if (!text.trim() || isVariableReference(text)) return true;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

interface JsonObjectEditorProps {
  value: string;
  onChange: (value: string) => void;
  onToggleReady?: (api: { raw: boolean; pairable: boolean; toggle: () => void }) => void;
}

/**
 * Structured editor for JSON object parameters. Simple JSON objects are edited
 * as key/value rows so variables become valid JSON strings; nested values and
 * arrays fall back to a raw JSON textarea.
 */
export function JsonObjectEditor({ value, onChange, onToggleReady }: JsonObjectEditorProps) {
  const [state, setState] = useState<JsonObjectState>(() => parseObject(value));
  const lastCommitted = useRef<string | null>(null);

  useEffect(() => {
    if (lastCommitted.current === value) {
      lastCommitted.current = null;
      return;
    }
    setState(parseObject(value));
  }, [value]);

  function commit(next: JsonObjectState): void {
    const serialized = next.raw ? next.rawText : serializeRows(next.rows);
    lastCommitted.current = serialized;
    setState(next);
    onChange(serialized);
  }

  function updateRow(index: number, patch: Partial<JsonPair>): void {
    const rows = state.rows.map((row, rowIndex) =>
      rowIndex === index ? { ...row, ...patch } : row,
    );
    commit({ ...state, raw: false, rows });
  }

  function addRow(): void {
    commit({
      ...state,
      raw: false,
      rows: [...state.rows, emptyRow()],
    });
  }

  function removeRow(index: number): void {
    const rows = state.rows.filter((_, rowIndex) => rowIndex !== index);
    commit({
      ...state,
      raw: false,
      rows: rows.length > 0 ? rows : [emptyRow()],
    });
  }

  function toggleMode(): void {
    if (!state.raw) {
      const text = serializeRows(state.rows);
      const pretty = text ? JSON.stringify(JSON.parse(text), null, 2) : '';
      commit({ raw: true, rows: [], rawText: pretty, valid: true, pairable: true });
      return;
    }
    const parsed = parseObject(state.rawText);
    if (parsed.pairable) {
      commit(parsed);
    }
  }

  const toggleRef = useRef(toggleMode);
  toggleRef.current = toggleMode;
  const toggle = useCallback(() => toggleRef.current(), []);
  useEffect(() => {
    onToggleReady?.({ raw: state.raw, pairable: state.pairable, toggle });
  }, [onToggleReady, state.pairable, state.raw, toggle]);

  const typeOptions: Array<{ value: JsonValueType; label: string }> = [
    { value: 'string', label: t('ui.designer.jsonObjectEditor.types.string') },
    { value: 'number', label: t('ui.designer.jsonObjectEditor.types.number') },
    { value: 'boolean', label: t('ui.designer.jsonObjectEditor.types.boolean') },
    { value: 'null', label: t('ui.designer.jsonObjectEditor.types.null') },
  ];

  return (
    <div className="json-object-editor">
      {state.raw ? (
        <>
          <UiTextArea
            className="text-input textarea"
            value={state.rawText}
            onChange={(event) => {
              const text = event.target.value;
              const parsed = parseObject(text);
              commit({
                ...state,
                rawText: text,
                valid: validJson(text),
                pairable: parsed.pairable,
              });
            }}
            rows={4}
            placeholder='{"key":"value"}'
          />
          {!state.valid ? (
            <Typography.Text type="danger">
              {t('ui.designer.jsonObjectEditor.invalid')}
            </Typography.Text>
          ) : null}
        </>
      ) : (
        <>
          {state.rows.map((row, index) => {
            const hasVariable = row.value.includes('{{');
            const emptyOnly = state.rows.length === 1 && !row.key.trim() && !row.value.trim();
            return (
              <div className="json-object-row" key={index}>
                <UiTextArea
                  value={row.key}
                  rows={1}
                  onChange={(event) => updateRow(index, { key: event.target.value })}
                  placeholder={t('ui.designer.jsonObjectEditor.key')}
                  className="json-object-key"
                />
                <Select
                  className="json-object-type"
                  value={row.type}
                  options={typeOptions}
                  disabled={hasVariable}
                  onChange={(next) => updateRow(index, { type: next as JsonValueType })}
                />
                <UiTextArea
                  value={row.value}
                  rows={1}
                  onChange={(event) =>
                    updateRow(index, {
                      value: event.target.value,
                      type: event.target.value.includes('{{') ? 'string' : row.type,
                    })
                  }
                  placeholder={t('ui.designer.jsonObjectEditor.value')}
                  className="json-object-value"
                />
                {emptyOnly ? null : (
                  <UiButton
                    type="button"
                    className="text danger icon-button"
                    aria-label={t('ui.designer.jsonObjectEditor.remove')}
                    onClick={() => removeRow(index)}
                  >
                    <DeleteOutlined />
                  </UiButton>
                )}
              </div>
            );
          })}
          <UiButton type="button" className="dashed json-object-add" block onClick={addRow}>
            {t('ui.designer.jsonObjectEditor.add')}
          </UiButton>
        </>
      )}
    </div>
  );
}
