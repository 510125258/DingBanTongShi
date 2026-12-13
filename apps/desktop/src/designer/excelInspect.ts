import { invoke } from '@tauri-apps/api/core';

export interface ExcelSheetInfo {
  name: string;
  headers: string[];
  columns: number;
  rows: number;
  sample: string[][];
}

export interface ExcelInspection {
  active: string | null;
  sheets: ExcelSheetInfo[];
}

export const EMPTY_EXCEL_INSPECTION: ExcelInspection = { active: null, sheets: [] };

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function normalizeExcelInspection(value: unknown): ExcelInspection {
  if (!value || typeof value !== 'object') return EMPTY_EXCEL_INSPECTION;
  const record = value as Record<string, unknown>;
  const rawSheets = Array.isArray(record.sheets) ? record.sheets : [];
  const sheets: ExcelSheetInfo[] = [];
  for (const item of rawSheets) {
    if (!item || typeof item !== 'object') continue;
    const sheet = item as Record<string, unknown>;
    const name = typeof sheet.name === 'string' ? sheet.name : '';
    if (!name) continue;
    const headers = Array.isArray(sheet.headers)
      ? sheet.headers.map((header) => String(header))
      : [];
    const sample = Array.isArray(sheet.sample)
      ? sheet.sample.map((row) =>
          Array.isArray(row)
            ? row.map((cell) => (cell === null || cell === undefined ? '' : String(cell)))
            : [],
        )
      : [];
    sheets.push({
      name,
      headers,
      columns: Number.isFinite(Number(sheet.columns)) ? Number(sheet.columns) : headers.length,
      rows: Number.isFinite(Number(sheet.rows))
        ? Number(sheet.rows)
        : Math.max(sample.length - 1, 0),
      sample,
    });
  }
  return {
    active: typeof record.active === 'string' ? record.active : null,
    sheets,
  };
}

const cache = new Map<string, Promise<ExcelInspection>>();

/** Inspect an xlsx file once per path; failures fall back to an empty picker. */
export function loadExcelInspection(path: string): Promise<ExcelInspection> {
  const key = path.trim();
  if (!key || !isTauriRuntime()) return Promise.resolve(EMPTY_EXCEL_INSPECTION);
  const cached = cache.get(key);
  if (cached) return cached;
  const pending = invoke<string>('inspect_excel', { path: key })
    .then((text) => normalizeExcelInspection(JSON.parse(text) as unknown))
    .catch(() => EMPTY_EXCEL_INSPECTION);
  cache.set(key, pending);
  return pending;
}

export function forgetExcelInspection(path?: string): void {
  if (path === undefined) {
    cache.clear();
    return;
  }
  cache.delete(path.trim());
}
