import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface DeviceLockOptions {
  /** Directory holding the <serial>.lock files. */
  directory?: string;
  /** How long to wait for a busy device before failing. */
  timeoutMs?: number;
  pollMs?: number;
}

export interface DeviceLockGroup {
  serials: string[];
  release(): void;
}

function lockDirectory(options: DeviceLockOptions): string {
  return (
    options.directory ??
    join(process.env.LOCALAPPDATA || tmpdir(), 'DingBanTongShi', 'device-locks')
  );
}

export function deviceLockFileName(serial: string): string {
  const safe = serial.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  return `${safe || 'default'}.lock`;
}

function processAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function isStale(path: string): boolean {
  try {
    const content = JSON.parse(readFileSync(path, 'utf8')) as { pid?: number };
    if (!processAlive(Number(content.pid))) return true;
    return Date.now() - statSync(path).mtimeMs > 6 * 60 * 60 * 1000;
  } catch {
    return true;
  }
}

/**
 * Acquire exclusive per-device locks shared by every DingBanTongShi process.
 * Serials are sorted so two workflows never deadlock on a crossed order.
 */
export async function acquireDeviceLocks(
  serials: string[],
  options: DeviceLockOptions = {},
): Promise<DeviceLockGroup> {
  const directory = lockDirectory(options);
  const timeoutMs = Math.max(0, options.timeoutMs ?? 120_000);
  const pollMs = Math.max(50, options.pollMs ?? 500);
  const deadline = Date.now() + timeoutMs;
  const unique = [...new Set(serials.map((serial) => serial.trim()).filter(Boolean))].sort();
  const acquired: Array<{ serial: string; path: string }> = [];
  const releaseAll = (): void => {
    for (const lock of acquired.splice(0).reverse()) {
      try {
        unlinkSync(lock.path);
      } catch {
        // Another process may have cleaned up a stale lock already.
      }
    }
  };

  try {
    for (const serial of unique) {
      mkdirSync(directory, { recursive: true });
      const path = join(directory, deviceLockFileName(serial));
      for (;;) {
        try {
          const descriptor = openSync(path, 'wx');
          try {
            writeSync(
              descriptor,
              JSON.stringify({
                pid: process.pid,
                serial,
                createdAt: new Date().toISOString(),
              }),
            );
          } finally {
            closeSync(descriptor);
          }
          acquired.push({ serial, path });
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
          if (!existsSync(path)) continue;
          if (isStale(path)) {
            try {
              unlinkSync(path);
            } catch {
              // Race with another process removing the stale lock.
            }
            continue;
          }
          if (Date.now() >= deadline) {
            throw new Error(`mobile device is busy: ${serial}`, { cause: error });
          }
          await new Promise((resolve) => setTimeout(resolve, pollMs));
        }
      }
    }
  } catch (error) {
    releaseAll();
    throw error;
  }

  return {
    serials: acquired.map((lock) => lock.serial),
    release: releaseAll,
  };
}
