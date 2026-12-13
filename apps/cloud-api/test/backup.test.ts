import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { backupStore, listStoreBackups, pruneStoreBackups, restoreStore } from '../src/backup';

const directories: string[] = [];

function workspace(): { dir: string; store: string; backups: string } {
  const dir = mkdtempSync(join(tmpdir(), 'dingbantongshi-backup-'));
  directories.push(dir);
  return { dir, store: join(dir, 'store.json'), backups: join(dir, 'backups') };
}

afterEach(() => {
  while (directories.length > 0) {
    rmSync(directories.pop()!, { recursive: true, force: true });
  }
});

describe('cloud store backups', () => {
  it('backs up a valid store and lists it', () => {
    const { store, backups } = workspace();
    writeFileSync(store, JSON.stringify({ tenants: [{ id: 't1' }] }));

    const backup = backupStore(store, backups, new Date(2026, 11, 8, 9, 10, 11));

    expect(backup.name).toBe('dingbantongshi-store-20261208-091011.json');
    expect(existsSync(backup.path)).toBe(true);
    expect(JSON.parse(readFileSync(backup.path, 'utf8'))).toEqual({
      tenants: [{ id: 't1' }],
    });
    expect(listStoreBackups(backups).map((item) => item.name)).toEqual([backup.name]);
  });

  it('falls back to the .bak snapshot without moving a corrupt primary', () => {
    const { store, backups } = workspace();
    writeFileSync(store, '{"broken"');
    writeFileSync(`${store}.bak`, JSON.stringify({ users: [{ id: 'u1' }] }));

    const backup = backupStore(store, backups, new Date(2026, 11, 8, 10, 0, 0));

    expect(readFileSync(store, 'utf8')).toBe('{"broken"');
    expect(JSON.parse(readFileSync(backup.path, 'utf8'))).toEqual({ users: [{ id: 'u1' }] });
  });

  it('prunes older backups and keeps the requested number', () => {
    const { store, backups } = workspace();
    writeFileSync(store, JSON.stringify({ marker: 'current' }));
    const first = backupStore(store, backups, new Date(2026, 11, 6, 9, 0, 0));
    const second = backupStore(store, backups, new Date(2026, 11, 7, 9, 0, 0));
    const third = backupStore(store, backups, new Date(2026, 11, 8, 9, 0, 0));
    utimesSync(first.path, new Date(2026, 11, 6, 9, 0, 0), new Date(2026, 11, 6, 9, 0, 0));
    utimesSync(second.path, new Date(2026, 11, 7, 9, 0, 0), new Date(2026, 11, 7, 9, 0, 0));
    utimesSync(third.path, new Date(2026, 11, 8, 9, 0, 0), new Date(2026, 11, 8, 9, 0, 0));

    const removed = pruneStoreBackups(backups, 2);

    expect(removed).toEqual([first.name]);
    expect(listStoreBackups(backups).map((item) => item.name)).toEqual([third.name, second.name]);
  });

  it('restores a snapshot and preserves the previous store', () => {
    const { store, backups } = workspace();
    writeFileSync(store, JSON.stringify({ marker: 'current' }));
    const backup = backupStore(store, backups, new Date(2026, 11, 8, 9, 0, 0));
    writeFileSync(backup.path, JSON.stringify({ marker: 'restored' }));

    const result = restoreStore(store, backup.path, new Date(2026, 11, 8, 11, 22, 33));

    expect(JSON.parse(readFileSync(store, 'utf8'))).toEqual({ marker: 'restored' });
    expect(JSON.parse(readFileSync(`${store}.bak`, 'utf8'))).toEqual({ marker: 'current' });
    expect(result.safetyCopy).toContain('before-restore-20261208-112233');
    expect(JSON.parse(readFileSync(result.safetyCopy!, 'utf8'))).toEqual({ marker: 'current' });
  });

  it('rejects an invalid restore file without touching the store', () => {
    const { store, dir } = workspace();
    writeFileSync(store, JSON.stringify({ marker: 'current' }));
    const invalid = join(dir, 'invalid.json');
    writeFileSync(invalid, '[]');

    expect(() => restoreStore(store, invalid)).toThrow('JSON object');
    expect(JSON.parse(readFileSync(store, 'utf8'))).toEqual({ marker: 'current' });
    expect(readdirSync(dir).filter((name) => name.includes('before-restore'))).toEqual([]);
  });
});
