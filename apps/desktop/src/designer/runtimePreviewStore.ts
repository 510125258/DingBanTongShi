const STORAGE_KEY = 'dingbantongshi.designer.runtimePreview.v1';
const MAX_DRAFTS = 10;
const MAX_VARIABLES = 60;
const MAX_ROWS = 30;
const MAX_COLUMNS = 24;
const MAX_STRING = 1000;

interface RuntimePreview {
  savedAt: string;
  variables: Record<string, unknown>;
}

function isSensitiveName(name: string): boolean {
  return /password|passwd|secret|token|credential|apikey|api_key/i.test(name);
}

export function sanitizeRuntimeVariables(
  variables?: Record<string, unknown> | null,
): Record<string, unknown> {
  if (!variables) return {};
  const result: Record<string, unknown> = {};
  let count = 0;
  for (const [name, value] of Object.entries(variables)) {
    if (count >= MAX_VARIABLES) break;
    if (isSensitiveName(name)) continue;
    if (typeof value === 'string') {
      result[name] = value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      result[name] = value;
    } else if (Array.isArray(value)) {
      result[name] = value.every((row) => Array.isArray(row))
        ? value.slice(0, MAX_ROWS).map((row) => row.slice(0, MAX_COLUMNS))
        : value.slice(0, MAX_ROWS);
    } else if (value === null || value === undefined) {
      result[name] = null;
    } else {
      const text = JSON.stringify(value);
      result[name] = text.length > MAX_STRING ? `${text.slice(0, MAX_STRING)}…` : text;
    }
    count += 1;
  }
  return result;
}

function readStore(): Record<string, RuntimePreview> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, RuntimePreview>) : {};
  } catch {
    return {};
  }
}

export function saveRuntimePreview(
  draftId: string,
  variables?: Record<string, unknown> | null,
): void {
  if (typeof window === 'undefined' || !draftId || !variables) return;
  const sanitized = sanitizeRuntimeVariables(variables);
  if (Object.keys(sanitized).length === 0) return;
  try {
    const store = readStore();
    store[draftId] = { savedAt: new Date().toISOString(), variables: sanitized };
    const trimmed = Object.fromEntries(
      Object.entries(store)
        .sort(([, left], [, right]) => right.savedAt.localeCompare(left.savedAt))
        .slice(0, MAX_DRAFTS),
    );
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Runtime previews are best-effort.
  }
}

export function loadRuntimePreview(draftId: string): Record<string, unknown> {
  if (!draftId) return {};
  return readStore()[draftId]?.variables ?? {};
}
