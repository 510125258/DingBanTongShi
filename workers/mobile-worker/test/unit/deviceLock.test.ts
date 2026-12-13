import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { acquireDeviceLocks, deviceLockFileName } from '../../src/deviceLock';

describe('device locks', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dingbantongshi-device-lock-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('acquires sorted locks and releases them', async () => {
    const group = await acquireDeviceLocks(['emulator-5556', 'emulator-5554'], {
      directory,
      timeoutMs: 0,
    });
    expect(group.serials).toEqual(['emulator-5554', 'emulator-5556']);
    const path = join(directory, deviceLockFileName('emulator-5554'));
    const record = JSON.parse(await readFile(path, 'utf8')) as { pid: number; serial: string };
    expect(record.pid).toBe(process.pid);
    expect(record.serial).toBe('emulator-5554');
    group.release();
    expect(existsSync(path)).toBe(false);
  });

  it('fails fast when a device is already locked', async () => {
    const first = await acquireDeviceLocks(['emulator-5554'], { directory, timeoutMs: 0 });
    await expect(
      acquireDeviceLocks(['emulator-5554'], { directory, timeoutMs: 0 }),
    ).rejects.toThrow('mobile device is busy: emulator-5554');
    first.release();
  });

  it('replaces a stale lock from a dead process', async () => {
    const path = join(directory, deviceLockFileName('10.0.0.2:5555'));
    await writeFile(path, JSON.stringify({ pid: 999_999, serial: '10.0.0.2:5555' }));
    const group = await acquireDeviceLocks(['10.0.0.2:5555'], { directory, timeoutMs: 0 });
    expect(group.serials).toEqual(['10.0.0.2:5555']);
    const record = JSON.parse(await readFile(path, 'utf8')) as { pid: number };
    expect(record.pid).toBe(process.pid);
    group.release();
  });

  it('sanitizes wireless serials into safe file names', () => {
    expect(deviceLockFileName('10.0.0.2:5555')).toBe('10.0.0.2_5555.lock');
    expect(deviceLockFileName('../escape')).toBe('.._escape.lock');
  });
});
