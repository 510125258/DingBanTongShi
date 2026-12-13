import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

import { writeStoreFile } from './storeFile.js';

const BACKUP_NAME = /^dingbantongshi-store-(\d{8}-\d{6})\.json$/;

export interface StoreBackup {
  name: string;
  path: string;
  size: number;
  createdAt: string;
}

function timestamp(date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function parseSnapshot(text: string): unknown {
  const value = JSON.parse(text) as unknown;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('store snapshot must be a JSON object');
  }
  return value;
}

/**
 * Reads the primary snapshot, falling back to `.bak`, without modifying either
 * file. A corrupt primary is reported but never moved by a backup run.
 */
function latestSnapshot(storeFile: string): { snapshot: unknown; source: string } {
  for (const path of [storeFile, `${storeFile}.bak`]) {
    if (!existsSync(path)) {
      continue;
    }
    try {
      return { snapshot: parseSnapshot(readFileSync(path, 'utf8')), source: path };
    } catch (error) {
      console.warn(`cannot use ${path}: ${String(error)}`);
    }
  }
  throw new Error(`no valid store snapshot found at ${storeFile}`);
}

/**
 * Copies the current valid store snapshot (or its `.bak` fallback) into
 * `<backupDir>/dingbantongshi-store-<timestamp>.json`.
 */
export function backupStore(storeFile: string, backupDir: string, date = new Date()): StoreBackup {
  const { snapshot, source } = latestSnapshot(storeFile);
  mkdirSync(backupDir, { recursive: true });
  const name = `dingbantongshi-store-${timestamp(date)}.json`;
  const path = join(backupDir, name);
  writeStoreFile(path, JSON.stringify(snapshot, null, 2), { keepBackup: false });
  if (source !== storeFile) {
    console.warn(`backed up ${source} because the primary snapshot is unusable`);
  }
  return {
    name,
    path,
    size: statSync(path).size,
    createdAt: date.toISOString(),
  };
}

export function listStoreBackups(backupDir: string): StoreBackup[] {
  if (!existsSync(backupDir)) {
    return [];
  }
  return readdirSync(backupDir)
    .filter((name) => BACKUP_NAME.test(name))
    .map((name) => {
      const path = join(backupDir, name);
      const stat = statSync(path);
      return {
        name,
        path,
        size: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    })
    .sort((left, right) => right.name.localeCompare(left.name));
}

/** Removes older backups, keeping the newest `keep` files. */
export function pruneStoreBackups(backupDir: string, keep = 14): string[] {
  const max = Math.max(1, Math.floor(keep));
  const removed: string[] = [];
  for (const backup of listStoreBackups(backupDir).slice(max)) {
    try {
      rmSync(backup.path, { force: true });
      removed.push(backup.name);
    } catch {
      // Keep pruning even when one file cannot be removed.
    }
  }
  return removed;
}

/**
 * Replaces the store with a previously exported snapshot. The previous
 * primary file is preserved both as `.bak` (by the atomic writer) and as a
 * timestamped `.before-restore-*` file.
 */
export function restoreStore(
  storeFile: string,
  backupFile: string,
  date = new Date(),
): { safetyCopy: string | null; size: number } {
  const text = readFileSync(backupFile, 'utf8');
  parseSnapshot(text);
  let safetyCopy: string | null = null;
  if (existsSync(storeFile)) {
    safetyCopy = `${storeFile}.before-restore-${timestamp(date)}`;
    copyFileSync(storeFile, safetyCopy);
  }
  mkdirSync(dirname(storeFile), { recursive: true });
  writeStoreFile(storeFile, text, { keepBackup: true });
  return { safetyCopy, size: statSync(storeFile).size };
}
