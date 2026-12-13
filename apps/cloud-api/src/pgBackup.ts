import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';

export interface PgConnection {
  host: string;
  port: string;
  user: string;
  password: string;
  database: string;
}

export interface NativeBackupTargets {
  rpoMinutes: number;
  rtoMinutes: number;
}

export interface NativeBackupManifest {
  version: 1;
  kind: 'postgres-native';
  createdAt: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  database: string;
  host: string;
  port: string;
  user: string;
  format: 'custom';
  file: string;
  size: number;
  sha256: string;
  tableCounts: Record<string, number>;
  targets: NativeBackupTargets;
  rpoSeconds: number | null;
}

export interface NativeBackupStatus {
  configured: true;
  directory: string;
  targets: NativeBackupTargets;
  lastBackup: NativeBackupManifest | null;
  ageSeconds: number | null;
  withinRpo: boolean | null;
  count: number;
}

export interface NativeDrillReport {
  version: 1;
  kind: 'postgres-native-drill';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  backup: string;
  backupSha256: string;
  drillDatabase: string;
  ok: boolean;
  mismatches: Array<{ table: string; expected: number; actual: number }>;
  tableCounts: Record<string, number>;
  rtoSeconds: number;
  rtoTargetSeconds: number;
  withinRto: boolean;
}

export interface PgTools {
  pgDump: string;
  pgRestore: string;
  psql: string;
}

export interface PgToolOverrides {
  pgDump?: string;
  pgRestore?: string;
  psql?: string;
}

const BACKUP_NAME = /^dingbantongshi-pg-\d{8}-\d{6}(?:-[a-z0-9]{3,8})?\.dump$/;
const MANIFEST_SUFFIX = '.json';

/**
 * Core tables whose row counts are captured in the manifest and compared after
 * a restore drill. Missing tables are skipped so a partially migrated database
 * does not block a backup.
 */
const COUNTED_TABLES = [
  'dingbantongshi_tenants',
  'dingbantongshi_users',
  'dingbantongshi_devices',
  'dingbantongshi_licenses',
  'dingbantongshi_content_packages',
  'dingbantongshi_execution_summaries',
  'dingbantongshi_audit_events',
  'dingbantongshi_leads',
  'dingbantongshi_download_events',
  'dingbantongshi_work_queues',
  'dingbantongshi_queue_items',
  'dingbantongshi_workflow_releases',
  'dingbantongshi_slo_configs',
  'dingbantongshi_robot_groups',
  'dingbantongshi_robots',
  'dingbantongshi_instances',
  'dingbantongshi_instance_logs',
  'dingbantongshi_capacity_samples',
] as const;

export function parseDatabaseUrl(value: string): PgConnection {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('DATABASE_URL is not a valid URL');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('DATABASE_URL must use the postgres:// or postgresql:// scheme');
  }
  const database = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  return {
    host: url.hostname || '127.0.0.1',
    port: url.port || '5432',
    user: decodeURIComponent(url.username) || 'postgres',
    password: decodeURIComponent(url.password),
    database: database || 'postgres',
  };
}

export function resolvePgTools(overrides: PgToolOverrides = {}): PgTools {
  const binDir = process.env.DINGBANTONGSHI_PG_BIN?.trim();
  const executable = (name: string): string =>
    process.platform === 'win32' ? `${name}.exe` : name;
  const withBin = (name: string, value?: string): string => {
    const explicit = value?.trim();
    if (explicit) return explicit;
    return binDir ? join(binDir, name) : name;
  };
  return {
    pgDump: withBin(executable('pg_dump'), overrides.pgDump ?? process.env.DINGBANTONGSHI_PG_DUMP),
    pgRestore: withBin(
      executable('pg_restore'),
      overrides.pgRestore ?? process.env.DINGBANTONGSHI_PG_RESTORE,
    ),
    psql: withBin(executable('psql'), overrides.psql ?? process.env.DINGBANTONGSHI_PSQL),
  };
}

function pgEnvironment(connection: PgConnection, database?: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PGHOST: connection.host,
    PGPORT: connection.port,
    PGUSER: connection.user,
    PGPASSWORD: connection.password,
    PGDATABASE: database ?? connection.database,
  };
}

function runTool(bin: string, args: string[], env: NodeJS.ProcessEnv): string {
  const result = spawnSync(bin, args, {
    env,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error) {
    const cause = result.error as NodeJS.ErrnoException;
    if (cause.code === 'ENOENT') {
      throw new Error(
        `cannot find ${bin}; install PostgreSQL client tools or set DINGBANTONGSHI_PG_BIN / DINGBANTONGSHI_PG_DUMP / DINGBANTONGSHI_PG_RESTORE / DINGBANTONGSHI_PSQL`,
      );
    }
    throw new Error(`${bin} failed to start: ${cause.message}`);
  }
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim().split('\n').slice(-3).join(' ');
    throw new Error(`${bin} exited with code ${result.status}: ${detail || 'no output'}`);
  }
  return result.stdout;
}

function timestamp(date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function sha256File(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function countSql(): string {
  return COUNTED_TABLES.map((table) => `select '${table}', count(*) from ${table}`).join(';\n');
}

function parseCounts(stdout: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const line of stdout.split(/\r?\n/)) {
    const [table, value] = line.split('|');
    if (!table || value === undefined) continue;
    const count = Number(value);
    if (Number.isFinite(count)) {
      counts[table] = count;
    }
  }
  return counts;
}

function collectTableCounts(
  connection: PgConnection,
  tools: PgTools,
  database?: string,
): Record<string, number> {
  const stdout = runTool(
    tools.psql,
    ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=0', '-c', countSql()],
    pgEnvironment(connection, database),
  );
  return parseCounts(stdout);
}

export function manifestPathFor(dumpPath: string): string {
  return dumpPath.replace(/\.dump$/, MANIFEST_SUFFIX);
}

export function nextBackupPath(directory: string, now = new Date()): string {
  mkdirSync(directory, { recursive: true });
  const base = `dingbantongshi-pg-${timestamp(now)}`;
  let candidate = join(directory, `${base}.dump`);
  if (existsSync(candidate) || existsSync(manifestPathFor(candidate))) {
    candidate = join(directory, `${base}-${randomBytes(2).toString('hex')}.dump`);
  }
  return candidate;
}

export function listNativeBackups(directory: string): NativeBackupManifest[] {
  if (!existsSync(directory)) {
    return [];
  }
  return readdirSync(directory)
    .filter((name) => BACKUP_NAME.test(name))
    .map((name) => readNativeManifest(join(directory, name.replace(/\.dump$/, MANIFEST_SUFFIX))))
    .filter((manifest): manifest is NativeBackupManifest => manifest !== null)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

export function readNativeManifest(path: string): NativeBackupManifest | null {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as NativeBackupManifest;
    return value?.kind === 'postgres-native' && value.version === 1 ? value : null;
  } catch {
    return null;
  }
}

export function verifyNativeBackup(manifest: NativeBackupManifest): {
  ok: boolean;
  actualSha256: string | null;
  actualSize: number | null;
} {
  if (!existsSync(manifest.file)) {
    return { ok: false, actualSha256: null, actualSize: null };
  }
  const actualSize = statSync(manifest.file).size;
  const actualSha256 = sha256File(manifest.file);
  return {
    ok: actualSize === manifest.size && actualSha256 === manifest.sha256,
    actualSha256,
    actualSize,
  };
}

export function nativeBackupStatus(
  directory: string,
  targets: NativeBackupTargets,
  now = new Date(),
): NativeBackupStatus {
  const backups = listNativeBackups(directory);
  const lastBackup = backups[0] ?? null;
  const ageSeconds = lastBackup
    ? Math.max(0, Math.floor((now.getTime() - new Date(lastBackup.createdAt).getTime()) / 1000))
    : null;
  return {
    configured: true,
    directory,
    targets,
    lastBackup,
    ageSeconds,
    withinRpo: ageSeconds === null ? null : ageSeconds <= targets.rpoMinutes * 60,
    count: backups.length,
  };
}

export interface CreateNativeBackupOptions {
  databaseUrl: string;
  backupDir: string;
  targets: NativeBackupTargets;
  tools?: PgTools;
  now?: Date;
  keep?: number;
}

export function createNativeBackup(options: CreateNativeBackupOptions): NativeBackupManifest {
  const started = options.now ?? new Date();
  const connection = parseDatabaseUrl(options.databaseUrl);
  const tools = options.tools ?? resolvePgTools();
  const previous = listNativeBackups(options.backupDir)[0] ?? null;
  const file = nextBackupPath(options.backupDir, started);
  const env = pgEnvironment(connection);

  try {
    runTool(
      tools.pgDump,
      ['--format=custom', '--compress=9', '--no-owner', '--no-acl', '--file', file],
      env,
    );
  } catch (error) {
    rmSync(file, { force: true });
    throw error;
  }

  const finished = new Date();
  let tableCounts: Record<string, number> = {};
  try {
    tableCounts = collectTableCounts(connection, tools);
  } catch (error) {
    console.warn(
      `backup created but table counts could not be collected: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  const rpoSeconds = previous
    ? Math.max(0, Math.floor((started.getTime() - new Date(previous.createdAt).getTime()) / 1000))
    : null;
  const manifest: NativeBackupManifest = {
    version: 1,
    kind: 'postgres-native',
    createdAt: finished.toISOString(),
    startedAt: started.toISOString(),
    finishedAt: finished.toISOString(),
    durationMs: Math.max(0, finished.getTime() - started.getTime()),
    database: connection.database,
    host: connection.host,
    port: connection.port,
    user: connection.user,
    format: 'custom',
    file,
    size: statSync(file).size,
    sha256: sha256File(file),
    tableCounts,
    targets: options.targets,
    rpoSeconds,
  };
  writeFileSync(manifestPathFor(file), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  if (options.keep !== undefined) {
    pruneNativeBackups(options.backupDir, options.keep);
  }
  return manifest;
}

export function pruneNativeBackups(directory: string, keep = 14): string[] {
  const max = Math.max(1, Math.floor(keep));
  const removed: string[] = [];
  for (const manifest of listNativeBackups(directory).slice(max)) {
    for (const path of [manifest.file, manifestPathFor(manifest.file)]) {
      try {
        rmSync(path, { force: true });
      } catch {
        // Keep pruning even when one file cannot be removed.
      }
    }
    removed.push(basename(manifest.file));
  }
  return removed;
}

export interface RestoreNativeBackupOptions {
  databaseUrl: string;
  manifest: NativeBackupManifest;
  tools?: PgTools;
  now?: Date;
}

export function restoreNativeBackup(options: RestoreNativeBackupOptions): {
  durationMs: number;
  safety: { ok: boolean; actualSha256: string | null; actualSize: number | null };
} {
  const connection = parseDatabaseUrl(options.databaseUrl);
  const tools = options.tools ?? resolvePgTools();
  const verification = verifyNativeBackup(options.manifest);
  if (!verification.ok) {
    throw new Error(
      `backup checksum verification failed for ${options.manifest.file} (expected ${options.manifest.sha256}, got ${verification.actualSha256 ?? 'missing'})`,
    );
  }
  const started = options.now ?? new Date();
  runTool(
    tools.pgRestore,
    [
      '--clean',
      '--if-exists',
      '--no-owner',
      '--no-acl',
      '-d',
      connection.database,
      options.manifest.file,
    ],
    pgEnvironment(connection),
  );
  return {
    durationMs: Math.max(0, Date.now() - started.getTime()),
    safety: verification,
  };
}

function drillDatabaseName(now: Date): string {
  return `dingbantongshi_drill_${timestamp(now).replace(/[^0-9]/g, '')}_${randomBytes(2).toString('hex')}`.slice(
    0,
    63,
  );
}

function quoteIdentifier(value: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(value)) {
    throw new Error(`invalid database identifier: ${value}`);
  }
  return `"${value}"`;
}

export function drillNativeBackup(options: {
  databaseUrl: string;
  manifest: NativeBackupManifest;
  tools?: PgTools;
  now?: Date;
}): NativeDrillReport {
  const connection = parseDatabaseUrl(options.databaseUrl);
  const tools = options.tools ?? resolvePgTools();
  const verification = verifyNativeBackup(options.manifest);
  if (!verification.ok) {
    throw new Error(`backup checksum verification failed for ${options.manifest.file}`);
  }
  if (Object.keys(options.manifest.tableCounts).length === 0) {
    throw new Error(
      'backup manifest has no table counts; rerun the backup with psql available before drilling',
    );
  }
  const started = options.now ?? new Date();
  const database = drillDatabaseName(started);
  const quoted = quoteIdentifier(database);
  const maintenance = { ...connection, database: 'postgres' };
  let tableCounts: Record<string, number> = {};
  let mismatches: NativeDrillReport['mismatches'] = [];
  let ok = false;
  let error: unknown;
  try {
    runTool(
      tools.psql,
      ['-X', '-q', '-c', `create database ${quoted}`],
      pgEnvironment(maintenance),
    );
    runTool(
      tools.pgRestore,
      ['--no-owner', '--no-acl', '-d', database, options.manifest.file],
      pgEnvironment(connection, database),
    );
    tableCounts = collectTableCounts(connection, tools, database);
    mismatches = Object.entries(options.manifest.tableCounts)
      .filter(([table, expected]) => (tableCounts[table] ?? 0) !== expected)
      .map(([table, expected]) => ({ table, expected, actual: tableCounts[table] ?? 0 }));
    ok = mismatches.length === 0;
  } catch (cause) {
    error = cause;
  } finally {
    try {
      runTool(
        tools.psql,
        ['-X', '-q', '-c', `drop database if exists ${quoted} with (force)`],
        pgEnvironment(maintenance),
      );
    } catch {
      try {
        runTool(
          tools.psql,
          ['-X', '-q', '-c', `drop database if exists ${quoted}`],
          pgEnvironment(maintenance),
        );
      } catch {
        // Cleanup failures are reported through the drill database name.
      }
    }
  }
  const finished = new Date();
  const durationMs = Math.max(0, finished.getTime() - started.getTime());
  const report: NativeDrillReport = {
    version: 1,
    kind: 'postgres-native-drill',
    startedAt: started.toISOString(),
    finishedAt: finished.toISOString(),
    durationMs,
    backup: options.manifest.file,
    backupSha256: options.manifest.sha256,
    drillDatabase: database,
    ok,
    mismatches,
    tableCounts,
    rtoSeconds: Math.round(durationMs / 1000),
    rtoTargetSeconds: options.manifest.targets.rtoMinutes * 60,
    withinRto: durationMs <= options.manifest.targets.rtoMinutes * 60 * 1000,
  };
  if (error) {
    throw new Error(
      `restore drill failed: ${error instanceof Error ? error.message : String(error)}; report ${JSON.stringify(report)}`,
    );
  }
  return report;
}

export function writeDrillReport(directory: string, report: NativeDrillReport): string {
  mkdirSync(directory, { recursive: true });
  const path = join(
    directory,
    `dingbantongshi-pg-drill-${timestamp(new Date(report.startedAt))}-${randomBytes(2).toString('hex')}.json`,
  );
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return path;
}

export function listDrillReports(directory: string): NativeDrillReport[] {
  if (!existsSync(directory)) {
    return [];
  }
  return readdirSync(directory)
    .filter((name) => /^dingbantongshi-pg-drill-.+\.json$/.test(name))
    .map((name) => {
      try {
        const value = JSON.parse(readFileSync(join(directory, name), 'utf8')) as NativeDrillReport;
        return value?.kind === 'postgres-native-drill' ? value : null;
      } catch {
        return null;
      }
    })
    .filter((report): report is NativeDrillReport => report !== null)
    .sort((left, right) => right.finishedAt.localeCompare(left.finishedAt));
}
