import { t } from './i18n';
export const BACKUP_FORMAT = 'dingbantongshi.backup';
export const BACKUP_VERSION = 1;

export interface LocalBackupPackage {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  data: Record<string, string>;
}

const BACKUP_KEYS = [
  'dingbantongshi.runtime.workspace.v1',
  'dingbantongshi.designer.workspace.v1',
  'dingbantongshi.element-library.v1',
  'dingbantongshi.keep-browser-open',
  'dingbantongshi.unattended-agent',
  'dingbantongshi.failure-alert.v1',
] as const;

const KEY_SET = new Set<string>(BACKUP_KEYS);

export function buildLocalBackup(storage: Pick<Storage, 'getItem'>): LocalBackupPackage {
  const data: Record<string, string> = {};
  for (const key of BACKUP_KEYS) {
    const value = storage.getItem(key);
    if (value !== null) {
      data[key] = value;
    }
  }
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    data,
  };
}

export function parseLocalBackup(text: string): LocalBackupPackage {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(t('ui.localBackupTs.backupFileIsNotValidJson', { value: String(error) }), {
      cause: error,
    });
  }
  if (!value || typeof value !== 'object') {
    throw new Error(t('ui.localBackupTs.invalidBackupFileFormat'));
  }
  const record = value as Partial<LocalBackupPackage>;
  if (record.format !== BACKUP_FORMAT) {
    throw new Error(t('ui.localBackupTs.notADingBanTongShiLocalBackupFile'));
  }
  if (record.version !== BACKUP_VERSION) {
    throw new Error(
      t('ui.localBackupTs.unsupportedBackupVersion', { value: String(record.version) }),
    );
  }
  if (!record.data || typeof record.data !== 'object' || Array.isArray(record.data)) {
    throw new Error(t('ui.localBackupTs.theBackupFileIsMissingData'));
  }
  const data: Record<string, string> = {};
  for (const [key, item] of Object.entries(record.data)) {
    if (!KEY_SET.has(key)) {
      throw new Error(t('ui.localBackupTs.backupContainsUnknownConfiguration', { key: key }));
    }
    if (typeof item !== 'string') {
      throw new Error(t('ui.localBackupTs.backupConfigurationIsNotAString', { key: key }));
    }
    data[key] = item;
  }
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt:
      typeof record.exportedAt === 'string' ? record.exportedAt : new Date().toISOString(),
    data,
  };
}

export function applyLocalBackup(
  pkg: LocalBackupPackage,
  storage: Pick<Storage, 'setItem' | 'removeItem'>,
): number {
  let restored = 0;
  for (const key of BACKUP_KEYS) {
    const value = pkg.data[key];
    if (value === undefined) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, value);
      restored += 1;
    }
  }
  return restored;
}

export function summarizeBackup(pkg: LocalBackupPackage): {
  tasks: number;
  drafts: number;
  elements: number;
} {
  const count = (key: string, field: string): number => {
    try {
      const parsed = JSON.parse(pkg.data[key] ?? '{}') as Record<string, unknown>;
      const value = parsed[field];
      return Array.isArray(value) ? value.length : 0;
    } catch {
      return 0;
    }
  };
  let elements: number;
  try {
    const parsed = JSON.parse(pkg.data['dingbantongshi.element-library.v1'] ?? '[]') as unknown;
    elements = Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    elements = 0;
  }
  return {
    tasks: count('dingbantongshi.runtime.workspace.v1', 'tasks'),
    drafts: count('dingbantongshi.designer.workspace.v1', 'drafts'),
    elements,
  };
}
