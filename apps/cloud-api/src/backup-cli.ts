import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  backupStore,
  listStoreBackups,
  pruneStoreBackups,
  restoreStore,
  type StoreBackup,
} from './backup.js';
import {
  createNativeBackup,
  drillNativeBackup,
  listDrillReports,
  listNativeBackups,
  manifestPathFor,
  pruneNativeBackups,
  readNativeManifest,
  resolvePgTools,
  restoreNativeBackup,
  verifyNativeBackup,
  writeDrillReport,
  type NativeBackupManifest,
  type NativeBackupTargets,
  type PgTools,
} from './pgBackup.js';

const apiRoot = fileURLToPath(new URL('..', import.meta.url));
const storeFile = process.env.DINGBANTONGSHI_STORE_FILE ?? join(apiRoot, '.data', 'store.json');
const backupDir = process.env.DINGBANTONGSHI_BACKUP_DIR ?? join(apiRoot, '.data', 'backups');
const databaseUrl = process.env.DATABASE_URL?.trim() ?? '';
const nativeBackupDir =
  process.env.DINGBANTONGSHI_PG_BACKUP_DIR ?? join(apiRoot, '.data', 'pg-backups');

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function has(name: string): boolean {
  return process.argv.includes(name);
}

function numberOption(name: string, fallback: number): number {
  const value = Number(option(name) ?? fallback);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function printList(backups: StoreBackup[]): void {
  if (backups.length === 0) {
    console.log(`暂无备份：${backupDir}`);
    return;
  }
  console.log(`备份目录：${backupDir}`);
  for (const backup of backups) {
    console.log(`${backup.name}  ${(backup.size / 1024).toFixed(1)} KB  ${backup.createdAt}`);
  }
}

function nativeTargets(): NativeBackupTargets {
  return {
    rpoMinutes: numberOption('--rpo-minutes', Number(process.env.DINGBANTONGSHI_RPO_MINUTES ?? 15)),
    rtoMinutes: numberOption('--rto-minutes', Number(process.env.DINGBANTONGSHI_RTO_MINUTES ?? 60)),
  };
}

function tools(): PgTools {
  return resolvePgTools({
    pgDump: option('--pg-dump'),
    pgRestore: option('--pg-restore'),
    psql: option('--psql'),
  });
}

function loadNativeManifest(file: string): NativeBackupManifest {
  const manifest = readNativeManifest(file.endsWith('.json') ? file : manifestPathFor(file));
  if (!manifest) {
    throw new Error(
      `cannot read native backup manifest for ${file}; expected ${manifestPathFor(file)}`,
    );
  }
  return manifest;
}

function printNativeList(): void {
  const backups = listNativeBackups(nativeBackupDir);
  if (backups.length === 0) {
    console.log(`暂无原生备份：${nativeBackupDir}`);
    return;
  }
  console.log(`原生备份目录：${nativeBackupDir}`);
  for (const backup of backups) {
    const total = Object.values(backup.tableCounts).reduce((sum, value) => sum + value, 0);
    console.log(
      `${backup.file}  ${(backup.size / 1024 / 1024).toFixed(2)} MB  ${backup.createdAt}  ${total} 行`,
    );
  }
  const drills = listDrillReports(nativeBackupDir).slice(0, 3);
  if (drills.length > 0) {
    console.log('最近恢复演练：');
    for (const report of drills) {
      console.log(
        `${report.finishedAt}  ${report.ok ? 'OK' : 'FAILED'}  RTO ${report.rtoSeconds}s/${report.rtoTargetSeconds}s  ${report.drillDatabase}`,
      );
    }
  }
}

function timed<T>(operation: () => T): { result: T; durationMs: number } {
  const started = Date.now();
  const result = operation();
  return { result, durationMs: Date.now() - started };
}

function runNativeBackup(): void {
  const targets = nativeTargets();
  const keep = numberOption('--keep', 14);
  const manifest = createNativeBackup({
    databaseUrl,
    backupDir: nativeBackupDir,
    targets,
    tools: tools(),
  });
  console.log(`原生备份完成：${manifest.file}`);
  console.log(`  大小：${(manifest.size / 1024 / 1024).toFixed(2)} MB`);
  console.log(`  耗时：${(manifest.durationMs / 1000).toFixed(1)} 秒`);
  console.log(`  SHA-256：${manifest.sha256}`);
  console.log(`  清单：${manifestPathFor(manifest.file)}`);
  if (manifest.rpoSeconds !== null) {
    const ageMinutes = manifest.rpoSeconds / 60;
    const within = manifest.rpoSeconds <= targets.rpoMinutes * 60;
    console.log(
      `  RPO：距上次备份 ${ageMinutes.toFixed(1)} 分钟 / 目标 ${targets.rpoMinutes} 分钟 ${
        within ? 'OK' : 'WARN'
      }`,
    );
  }
  if (keep > 0) {
    const removed = pruneNativeBackups(nativeBackupDir, keep);
    if (removed.length > 0) {
      console.log(`  已清理 ${removed.length} 个旧备份`);
    }
  }
}

function runNativeRestore(): void {
  const file = option('--restore');
  if (!file) {
    throw new Error('--restore requires a .dump path');
  }
  if (!has('--yes')) {
    throw new Error('恢复会覆盖目标数据库，请先停止 Cloud API，并追加 --yes 确认');
  }
  const manifest = loadNativeManifest(file);
  const verification = verifyNativeBackup(manifest);
  if (!verification.ok) {
    throw new Error(`备份校验失败：${manifest.file}`);
  }
  const { durationMs } = timed(() =>
    restoreNativeBackup({
      databaseUrl,
      manifest,
      tools: tools(),
    }),
  );
  console.log(`已恢复 ${manifest.file} -> ${manifest.database}`);
  console.log(`  耗时：${(durationMs / 1000).toFixed(1)} 秒`);
  console.log(
    `  RTO：目标 ${manifest.targets.rtoMinutes} 分钟 ${
      durationMs <= manifest.targets.rtoMinutes * 60_000 ? 'OK' : 'WARN'
    }`,
  );
}

function runNativeDrill(): void {
  const file = option('--drill');
  if (!file) {
    throw new Error('--drill requires a .dump path');
  }
  const manifest = loadNativeManifest(file);
  const report = drillNativeBackup({
    databaseUrl,
    manifest,
    tools: tools(),
  });
  const reportPath = writeDrillReport(nativeBackupDir, report);
  console.log(`恢复演练${report.ok ? '通过' : '失败'}：${report.drillDatabase}`);
  console.log(
    `  行数校验：${report.mismatches.length === 0 ? '一致' : JSON.stringify(report.mismatches)}`,
  );
  console.log(
    `  RTO：${report.rtoSeconds} 秒 / 目标 ${report.rtoTargetSeconds} 秒 ${
      report.withinRto ? 'OK' : 'WARN'
    }`,
  );
  console.log(`  报告：${reportPath}`);
  if (!report.ok || !report.withinRto) {
    process.exitCode = 1;
  }
}

try {
  if (databaseUrl) {
    if (has('--list')) {
      printNativeList();
      process.exit(0);
    }
    if (has('--restore')) {
      runNativeRestore();
      process.exit(0);
    }
    if (has('--drill')) {
      runNativeDrill();
      process.exit(process.exitCode ?? 0);
    }
    runNativeBackup();
    process.exit(0);
  }

  const restoreFile = option('--restore');
  if (restoreFile) {
    if (!has('--yes')) {
      console.error('恢复会覆盖当前 store，请先停止 Cloud API，并追加 --yes 确认。');
      process.exit(2);
    }
    const result = restoreStore(storeFile, restoreFile);
    console.log(`已恢复 ${restoreFile} -> ${storeFile}（${result.size} 字节）。`);
    if (result.safetyCopy) {
      console.log(`恢复前的 store 已保存为 ${result.safetyCopy}`);
    }
    process.exit(0);
  }

  if (has('--list')) {
    printList(listStoreBackups(backupDir));
    process.exit(0);
  }

  const keep = Number(option('--keep') ?? 14);
  const backup = backupStore(storeFile, backupDir);
  const removed = pruneStoreBackups(backupDir, Number.isFinite(keep) ? keep : 14);
  console.log(`已备份 ${storeFile} -> ${backup.path}（${backup.size} 字节）。`);
  if (removed.length > 0) {
    console.log(`已清理 ${removed.length} 个旧备份：${removed.join(', ')}`);
  }
} catch (error) {
  console.error(`备份或恢复失败：${String(error)}`);
  process.exit(1);
}
