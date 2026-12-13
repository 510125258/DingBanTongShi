import { randomBytes } from 'node:crypto';
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';

export type StoreLoadSource = 'primary' | 'backup' | 'seed';

export interface StoreLoadResult<T> {
  source: StoreLoadSource;
  value?: T;
  notes: string[];
}

export interface StoreWriteOptions {
  /** Copy the current primary file to `<file>.bak` before replacing it. */
  keepBackup?: boolean;
}

function parseSnapshot(text: string): unknown {
  const value = JSON.parse(text) as unknown;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('store snapshot must be a JSON object');
  }
  return value;
}

function preserveCorruptFile(file: string, notes: string[]): void {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let target = `${file}.corrupt-${stamp}`;
  if (existsSync(target)) {
    target = `${target}-${randomBytes(3).toString('hex')}`;
  }
  try {
    renameSync(file, target);
    notes.push(`preserved invalid store as ${target}`);
  } catch (error) {
    notes.push(`failed to preserve invalid store ${file}: ${String(error)}`);
  }
}

/**
 * Loads the newest valid store snapshot.
 *
 * Files are tried in order: the primary file, then `<file>.bak`. A file that
 * cannot be read or parsed is renamed to a timestamped `.corrupt-*` file so an
 * operator can inspect it instead of silently losing it. When neither file is
 * usable the caller is expected to seed a new store.
 */
export function loadStoreFile<T>(
  file: string,
  restore: (snapshot: unknown) => T,
): StoreLoadResult<T> {
  const notes: string[] = [];
  const candidates: Array<{ source: Exclude<StoreLoadSource, 'seed'>; path: string }> = [
    { source: 'primary', path: file },
    { source: 'backup', path: `${file}.bak` },
  ];
  for (const candidate of candidates) {
    if (!existsSync(candidate.path)) {
      continue;
    }
    let snapshot: unknown;
    try {
      snapshot = parseSnapshot(readFileSync(candidate.path, 'utf8'));
    } catch (error) {
      notes.push(`failed to read store from ${candidate.path}: ${String(error)}`);
      preserveCorruptFile(candidate.path, notes);
      continue;
    }
    try {
      return { source: candidate.source, value: restore(snapshot), notes };
    } catch (error) {
      notes.push(`failed to restore store from ${candidate.path}: ${String(error)}`);
      preserveCorruptFile(candidate.path, notes);
    }
  }
  return { source: 'seed', notes };
}

/**
 * Atomically replaces the store file.
 *
 * The snapshot is written and fsynced to a temporary file in the same
 * directory, the previous primary is copied to `<file>.bak`, and the temporary
 * file is renamed over the primary. A crash therefore leaves either the old or
 * the new complete file, never a truncated JSON document.
 */
export function writeStoreFile(file: string, text: string, options: StoreWriteOptions = {}): void {
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true });
  const temp = join(dir, `.${basename(file)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  let fd: number | undefined;
  try {
    fd = openSync(temp, 'w', 0o600);
    writeSync(fd, text);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;

    const backupFile = `${file}.bak`;
    const keepBackup = options.keepBackup !== false;
    if (keepBackup && existsSync(file)) {
      try {
        copyFileSync(file, backupFile);
      } catch (error) {
        console.error(`failed to update store backup: ${String(error)}`);
      }
    }

    renameSync(temp, file);

    // The first snapshot has no previous file to copy. Keep a copy of the
    // freshly written snapshot so a later corruption still has a fallback.
    if (keepBackup && !existsSync(backupFile)) {
      try {
        copyFileSync(file, backupFile);
      } catch (error) {
        console.error(`failed to create store backup: ${String(error)}`);
      }
    }

    if (process.platform !== 'win32') {
      try {
        const dirFd = openSync(dir, 'r');
        try {
          fsyncSync(dirFd);
        } finally {
          closeSync(dirFd);
        }
      } catch {
        // Directory fsync is best effort on platforms that allow it.
      }
    }
  } catch (error) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close failures while reporting the original error.
      }
    }
    try {
      rmSync(temp, { force: true });
    } catch {
      // Ignore cleanup failures.
    }
    throw error;
  }
}
