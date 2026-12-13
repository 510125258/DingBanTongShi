import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  listDrillReports,
  listNativeBackups,
  manifestPathFor,
  nativeBackupStatus,
  nextBackupPath,
  parseDatabaseUrl,
  pruneNativeBackups,
  readNativeManifest,
  resolvePgTools,
  verifyNativeBackup,
  writeDrillReport,
  type NativeBackupManifest,
} from '../src/pgBackup';

const directories: string[] = [];

function tempDir(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dingbantongshi-pg-backup-'));
  directories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function manifest(file: string, createdAt: string): NativeBackupManifest {
  const payload = readFileSync(file);
  return {
    version: 1,
    kind: 'postgres-native',
    createdAt,
    startedAt: createdAt,
    finishedAt: createdAt,
    durationMs: 1000,
    database: 'dingbantongshi',
    host: '127.0.0.1',
    port: '5432',
    user: 'postgres',
    format: 'custom',
    file,
    size: payload.length,
    sha256: createHash('sha256').update(payload).digest('hex'),
    tableCounts: { dingbantongshi_tenants: 2 },
    targets: { rpoMinutes: 15, rtoMinutes: 60 },
    rpoSeconds: 60,
  };
}

describe('PostgreSQL native backup helpers', () => {
  it('parses DATABASE_URL including encoded credentials', () => {
    expect(
      parseDatabaseUrl('postgresql://user%40corp:p%40ss@db.example.com:6543/dingbantongshi%20prod'),
    ).toEqual({
      host: 'db.example.com',
      port: '6543',
      user: 'user@corp',
      password: 'p@ss',
      database: 'dingbantongshi prod',
    });
    expect(() => parseDatabaseUrl('mysql://localhost/db')).toThrow(/postgres/);
  });

  it('resolves pg tool overrides', () => {
    const tools = resolvePgTools({
      pgDump: '/opt/pg/bin/pg_dump',
      pgRestore: '/opt/pg/bin/pg_restore',
      psql: '/opt/pg/bin/psql',
    });
    expect(tools.pgDump).toBe('/opt/pg/bin/pg_dump');
    expect(tools.pgRestore).toBe('/opt/pg/bin/pg_restore');
    expect(tools.psql).toBe('/opt/pg/bin/psql');
  });

  it('verifies checksum, lists manifests and reports RPO status', () => {
    const directory = tempDir();
    const dump = join(directory, 'dingbantongshi-pg-20261210-120000.dump');
    writeFileSync(dump, 'custom-format-dump');
    const createdAt = new Date(Date.now() - 5 * 60_000).toISOString();
    const value = manifest(dump, createdAt);
    writeFileSync(manifestPathFor(dump), JSON.stringify(value));

    expect(readNativeManifest(manifestPathFor(dump))?.database).toBe('dingbantongshi');
    expect(listNativeBackups(directory)).toHaveLength(1);
    expect(verifyNativeBackup(value)).toMatchObject({ ok: true, actualSize: 18 });

    const status = nativeBackupStatus(directory, { rpoMinutes: 15, rtoMinutes: 60 });
    expect(status.count).toBe(1);
    expect(status.ageSeconds).toBeGreaterThanOrEqual(299);
    expect(status.withinRpo).toBe(true);

    writeFileSync(dump, 'tampered');
    expect(verifyNativeBackup(value).ok).toBe(false);
  });

  it('prunes old backups and keeps manifests in sync', () => {
    const directory = tempDir();
    const names = ['20261209-120000', '20261210-120000', '20261211-120000'];
    for (const name of names) {
      const dump = join(directory, `dingbantongshi-pg-${name}.dump`);
      writeFileSync(dump, name);
      writeFileSync(
        manifestPathFor(dump),
        JSON.stringify(
          manifest(
            dump,
            new Date(
              `${name.slice(0, 4)}-${name.slice(4, 6)}-${name.slice(6, 8)}T12:00:00.000Z`,
            ).toISOString(),
          ),
        ),
      );
    }

    const removed = pruneNativeBackups(directory, 2);
    expect(removed).toHaveLength(1);
    expect(listNativeBackups(directory)).toHaveLength(2);
  });

  it('avoids dump name collisions and records drill reports', () => {
    const directory = tempDir();
    const first = nextBackupPath(directory, new Date('2026-12-10T12:00:00.000Z'));
    writeFileSync(first, 'one');
    const second = nextBackupPath(directory, new Date('2026-12-10T12:00:00.000Z'));
    expect(second).not.toBe(first);

    const report = {
      version: 1 as const,
      kind: 'postgres-native-drill' as const,
      startedAt: '2026-12-10T12:00:00.000Z',
      finishedAt: '2026-12-10T12:00:05.000Z',
      durationMs: 5000,
      backup: first,
      backupSha256: 'abc',
      drillDatabase: 'dingbantongshi_drill_test',
      ok: true,
      mismatches: [],
      tableCounts: { dingbantongshi_tenants: 2 },
      rtoSeconds: 5,
      rtoTargetSeconds: 60,
      withinRto: true,
    };
    const reportPath = writeDrillReport(directory, report);
    expect(listDrillReports(directory)[0]).toMatchObject({ ok: true, rtoSeconds: 5 });
    expect(reportPath).toContain('dingbantongshi-pg-drill-');
  });
});
