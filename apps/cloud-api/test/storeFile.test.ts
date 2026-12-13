import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { loadStoreFile, writeStoreFile } from '../src/storeFile';

const directories: string[] = [];

function workspace(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dingbantongshi-store-'));
  directories.push(dir);
  return dir;
}

afterEach(() => {
  while (directories.length > 0) {
    rmSync(directories.pop()!, { recursive: true, force: true });
  }
});

describe('cloud store file', () => {
  it('writes atomically and keeps the previous snapshot as a backup', () => {
    const dir = workspace();
    const file = join(dir, 'store.json');

    writeStoreFile(file, JSON.stringify({ version: 'v1' }, null, 2), { keepBackup: false });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 'v1' });
    expect(existsSync(`${file}.bak`)).toBe(false);

    writeStoreFile(file, JSON.stringify({ version: 'v2' }, null, 2));
    expect(JSON.parse(readFileSync(`${file}.bak`, 'utf8'))).toEqual({ version: 'v1' });
    writeStoreFile(file, JSON.stringify({ version: 'v3' }, null, 2));
    expect(JSON.parse(readFileSync(`${file}.bak`, 'utf8'))).toEqual({ version: 'v2' });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 'v3' });

    expect(readdirSync(dir).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('creates a fallback copy even for the first snapshot', () => {
    const dir = workspace();
    const file = join(dir, 'store.json');

    writeStoreFile(file, JSON.stringify({ version: 'first' }));

    expect(JSON.parse(readFileSync(`${file}.bak`, 'utf8'))).toEqual({ version: 'first' });
  });

  it('loads the primary snapshot when it is valid', () => {
    const dir = workspace();
    const file = join(dir, 'store.json');
    writeStoreFile(file, JSON.stringify({ marker: 'primary' }), { keepBackup: false });
    writeFileSync(`${file}.bak`, JSON.stringify({ marker: 'backup' }));

    const result = loadStoreFile(file, (snapshot) => snapshot as { marker: string });

    expect(result.source).toBe('primary');
    expect(result.value).toEqual({ marker: 'primary' });
    expect(result.notes).toEqual([]);
  });

  it('recovers from the backup and preserves the corrupt primary', () => {
    const dir = workspace();
    const file = join(dir, 'store.json');
    writeFileSync(file, '{"tenants":[{"id":"broken"');
    writeFileSync(`${file}.bak`, JSON.stringify({ marker: 'backup' }));

    const result = loadStoreFile(file, (snapshot) => snapshot as { marker: string });

    expect(result.source).toBe('backup');
    expect(result.value).toEqual({ marker: 'backup' });
    expect(existsSync(file)).toBe(false);
    const corrupt = readdirSync(dir).filter((name) => name.includes('.corrupt-'));
    expect(corrupt).toHaveLength(1);
    expect(readFileSync(join(dir, corrupt[0]!), 'utf8')).toContain('broken');
  });

  it('asks the caller to seed when both files are unusable', () => {
    const dir = workspace();
    const file = join(dir, 'store.json');
    writeFileSync(file, '[]');
    writeFileSync(`${file}.bak`, 'not json');

    const result = loadStoreFile(file, (snapshot) => snapshot);

    expect(result.source).toBe('seed');
    expect(result.value).toBeUndefined();
    expect(result.notes.filter((note) => note.startsWith('failed to read'))).toHaveLength(2);
    expect(readdirSync(dir).filter((name) => name.includes('.corrupt-'))).toHaveLength(2);
  });

  it('falls back to the backup when restoring a valid JSON snapshot fails', () => {
    const dir = workspace();
    const file = join(dir, 'store.json');
    writeFileSync(file, JSON.stringify({ marker: 'primary' }));
    writeFileSync(`${file}.bak`, JSON.stringify({ marker: 'backup' }));

    const result = loadStoreFile(file, (snapshot) => {
      const record = snapshot as { marker: string };
      if (record.marker === 'primary') {
        throw new Error('unsupported schema');
      }
      return record;
    });

    expect(result.source).toBe('backup');
    expect(result.value).toEqual({ marker: 'backup' });
    expect(result.notes[0]).toContain('unsupported schema');
  });
});
