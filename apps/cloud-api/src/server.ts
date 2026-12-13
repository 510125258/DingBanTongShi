import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

import { generateSigningKeyPair, type KeyPairPem } from '@dingbantongshi/cloud-domain';

import { createApp } from './app.js';
import { loadDeploymentLicense } from './deploymentLicense.js';
import { openLocalArtifactStorage, openS3ArtifactStorage } from './artifactStorage.js';
import { cleanupExpiredArtifacts } from './artifactRetention.js';
import { evaluateTenantSlo } from './sloEvaluation.js';
import { openWebhookSecret } from './sloSecrets.js';
import { CloudStore, type CloudStoreSnapshot } from './store.js';
import { openPostgresRepository, type PostgresRepository } from './postgresRepository.js';
import { openPostgresSnapshotStore, type PostgresSnapshotStore } from './postgresSnapshot.js';
import { loadStoreFile, writeStoreFile } from './storeFile.js';

interface DevKeys {
  keys: KeyPairPem;
  authSecret: string;
}

const apiRoot = fileURLToPath(new URL('..', import.meta.url));
const keyFile = join(apiRoot, '.data', 'keys.json');

function loadDevKeys(): DevKeys {
  if (existsSync(keyFile)) {
    return JSON.parse(readFileSync(keyFile, 'utf8')) as DevKeys;
  }

  const keys = generateSigningKeyPair();
  const data: DevKeys = {
    keys,
    authSecret: randomBytes(32).toString('hex'),
  };
  mkdirSync(dirname(keyFile), { recursive: true });
  writeFileSync(keyFile, JSON.stringify(data, null, 2));
  return data;
}

const envKeys =
  process.env.LICENSE_PRIVATE_KEY && process.env.LICENSE_PUBLIC_KEY
    ? {
        keys: {
          privateKeyPem: process.env.LICENSE_PRIVATE_KEY,
          publicKeyPem: process.env.LICENSE_PUBLIC_KEY,
        },
        authSecret: process.env.AUTH_SECRET ?? randomBytes(32).toString('hex'),
      }
    : loadDevKeys();

const storeFile = process.env.DINGBANTONGSHI_STORE_FILE ?? join(apiRoot, '.data', 'store.json');
const databaseUrl = process.env.DATABASE_URL?.trim();
const storeDriver =
  process.env.DINGBANTONGSHI_STORE_DRIVER?.trim() || (databaseUrl ? 'postgres' : 'file');
let store: CloudStore;
let postgres: PostgresSnapshotStore | null = null;
let repository: PostgresRepository | null = null;
let initialPersist: 'seed' | 'backup' | null = null;

if (databaseUrl && storeDriver === 'postgres') {
  repository = await openPostgresRepository(databaseUrl, join(apiRoot, 'migrations'));
  const snapshot = await repository.load();
  store = new CloudStore(envKeys.keys);
  if (snapshot === null) {
    const legacy = await repository.loadLegacySnapshot();
    if (legacy) {
      store.restore(legacy as Partial<CloudStoreSnapshot>);
      await repository.save(store.snapshot());
      console.log('imported legacy PostgreSQL snapshot into relational tables');
    } else {
      store.seed();
      initialPersist = 'seed';
    }
  } else {
    try {
      store.restore(snapshot as Partial<CloudStoreSnapshot>);
    } catch (error) {
      await repository.close();
      throw new Error(`failed to restore PostgreSQL relational store: ${String(error)}`, {
        cause: error,
      });
    }
  }
  console.log('store persistence: PostgreSQL relational');
} else if (databaseUrl) {
  postgres = await openPostgresSnapshotStore(databaseUrl);
  const snapshot = await postgres.load();
  store = new CloudStore(envKeys.keys);
  if (snapshot === null) {
    store.seed();
    initialPersist = 'seed';
  } else {
    try {
      store.restore(snapshot as Partial<CloudStoreSnapshot>);
    } catch (error) {
      await postgres.close();
      throw new Error(`failed to restore PostgreSQL store snapshot: ${String(error)}`, {
        cause: error,
      });
    }
  }
  console.log('store persistence: PostgreSQL snapshot');
} else {
  const loaded = loadStoreFile(storeFile, (snapshot) => {
    const candidate = new CloudStore(envKeys.keys);
    candidate.restore(snapshot as Partial<CloudStoreSnapshot>);
    return candidate;
  });
  for (const note of loaded.notes) {
    console.error(note);
  }
  if (loaded.source === 'backup') {
    console.warn(`recovered store from ${storeFile}.bak`);
  }
  store = loaded.value ?? new CloudStore(envKeys.keys);
  if (!loaded.value) {
    store.seed();
    initialPersist = 'seed';
  } else if (loaded.source === 'backup') {
    initialPersist = 'backup';
  }
  console.log(`store persistence: file ${storeFile}`);
}

async function persistStore(keepBackup = true): Promise<void> {
  try {
    if (repository) {
      await repository.save(store.snapshot());
    } else if (postgres) {
      await postgres.save(store.snapshot());
    } else {
      writeStoreFile(storeFile, JSON.stringify(store.snapshot(), null, 2), { keepBackup });
    }
  } catch (error) {
    console.error(`failed to persist store: ${String(error)}`);
  }
}

// Existing stores receive official templates added by newer client releases;
// the merge is persisted once when anything new was signed into the store.
if (store.syncOfficialTemplates() > 0) {
  initialPersist ??= 'seed';
}
if (store.seedConnectorTemplates() > 0) {
  initialPersist ??= 'seed';
}

// Materialize a freshly seeded store, or restore the primary file from the
// last good backup so the next write has a consistent base.
if (initialPersist) {
  await persistStore(initialPersist === 'seed');
}

let persistTimer: ReturnType<typeof setTimeout> | undefined;
function schedulePersist(): void {
  if (persistTimer) {
    return;
  }
  persistTimer = setTimeout(() => {
    persistTimer = undefined;
    void persistStore();
  }, 250);
}

const artifactBucket = process.env.DINGBANTONGSHI_ARTIFACT_S3_BUCKET?.trim();
const artifactDir =
  process.env.DINGBANTONGSHI_ARTIFACT_DIR?.trim() || join(apiRoot, '.data', 'artifacts');
const artifacts = artifactBucket
  ? openS3ArtifactStorage({
      bucket: artifactBucket,
      region: process.env.DINGBANTONGSHI_ARTIFACT_S3_REGION?.trim(),
      endpoint: process.env.DINGBANTONGSHI_ARTIFACT_S3_ENDPOINT?.trim(),
      forcePathStyle: process.env.DINGBANTONGSHI_ARTIFACT_S3_FORCE_PATH_STYLE === '1',
      prefix: process.env.DINGBANTONGSHI_ARTIFACT_S3_PREFIX?.trim(),
      accessKeyId: process.env.DINGBANTONGSHI_ARTIFACT_S3_ACCESS_KEY_ID?.trim(),
      secretAccessKey: process.env.DINGBANTONGSHI_ARTIFACT_S3_SECRET_ACCESS_KEY?.trim(),
    })
  : openLocalArtifactStorage(artifactDir);
console.log(
  artifactBucket
    ? `artifact storage: s3 bucket ${artifactBucket}`
    : `artifact storage: local ${artifactDir}`,
);

const artifactRetentionDays = Number(process.env.DINGBANTONGSHI_ARTIFACT_RETENTION_DAYS ?? 30);
if (Number.isFinite(artifactRetentionDays) && artifactRetentionDays > 0) {
  const cleanup = async () => {
    try {
      const result = await cleanupExpiredArtifacts(
        store.artifacts,
        artifacts,
        (tenantId) =>
          store.tenants.find((tenant) => tenant.id === tenantId)?.artifactRetentionDays ??
          artifactRetentionDays,
      );
      if (result.removed > 0) {
        store.artifacts = result.remaining;
        console.log(`artifact retention removed ${result.removed} expired files`);
        await persistStore();
      }
    } catch (error) {
      console.error(`artifact retention failed: ${String(error)}`);
    }
  };
  void cleanup();
  setInterval(() => void cleanup(), 24 * 60 * 60 * 1000).unref();
}

const sloIntervalMs = Math.max(
  60_000,
  Number(process.env.DINGBANTONGSHI_SLO_INTERVAL_MS ?? 5 * 60 * 1000) || 5 * 60 * 1000,
);
let sloRunning = false;
const evaluateSchedules = async () => {
  if (sloRunning) return;
  sloRunning = true;
  try {
    const offlineMs = Math.max(
      15_000,
      Number(process.env.DINGBANTONGSHI_ROBOT_OFFLINE_MS) || 120_000,
    );
    for (const tenant of store.tenants) {
      const config = store.sloConfigs.find((item) => item.tenantId === tenant.id);
      if (!config?.enabled || !config.webhookUrl) continue;
      try {
        const result = await evaluateTenantSlo(store, tenant.id, {
          offlineMs,
          webhookSecret: openWebhookSecret(config.webhookSecretCiphertext, envKeys.authSecret),
        });
        if (!result.delivery && !result.changed) continue;
        if (result.delivery) {
          store.auditEvent(
            tenant.id,
            'system',
            result.delivery.sent ? 'slo.auto_alert_sent' : 'slo.auto_alert_failed',
            tenant.id,
            {
              attempts: result.delivery.attempts,
              status: result.delivery.status,
              alerts: result.metrics.alerts.length,
              error: result.delivery.error,
            },
          );
        }
        if (result.changed) await persistStore();
      } catch (error) {
        console.error(`slo evaluation failed for tenant ${tenant.id}: ${String(error)}`);
      }
    }
  } finally {
    sloRunning = false;
  }
};
setInterval(() => void evaluateSchedules(), sloIntervalMs).unref();
setTimeout(() => void evaluateSchedules(), 15_000).unref();

const deploymentLicense = loadDeploymentLicense();
if (deploymentLicense) {
  console.log(
    `private deployment license: ${deploymentLicense.licenseId} (${deploymentLicense.customer})`,
  );
}
const handler = createApp({
  store,
  keys: envKeys.keys,
  authSecret: envKeys.authSecret,
  artifacts,
  deploymentLicense,
  internalToken: process.env.DINGBANTONGSHI_INTERNAL_TOKEN?.trim() || undefined,
  nativeBackup: databaseUrl
    ? {
        directory: process.env.DINGBANTONGSHI_PG_BACKUP_DIR ?? join(apiRoot, '.data', 'pg-backups'),
        targets: {
          rpoMinutes: Number(process.env.DINGBANTONGSHI_RPO_MINUTES ?? 15) || 15,
          rtoMinutes: Number(process.env.DINGBANTONGSHI_RTO_MINUTES ?? 60) || 60,
        },
      }
    : undefined,
});

const port = Number(process.env.PORT ?? 8788);
const host = process.env.HOST ?? '127.0.0.1';
const server = createServer((request, response) => {
  void handler(request, response).finally(schedulePersist);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void (async () => {
      await persistStore();
      await repository?.close();
      await postgres?.close();
      process.exit(0);
    })();
  });
}

server.listen(port, host, () => {
  console.log(`DingBanTongShi Cloud API listening on http://${host}:${port}`);
  console.log(`Platform admin: http://${host}:${port}/admin`);
  console.log(
    `Instance telemetry: ${
      process.env.DINGBANTONGSHI_INTERNAL_TOKEN?.trim()
        ? 'enabled'
        : 'disabled (DINGBANTONGSHI_INTERNAL_TOKEN is not set)'
    }`,
  );
  if (process.env.NODE_ENV !== 'production') {
    console.log('Dev platform login: admin@dingbantongshi.dev / DingBanTongShi!2026');
  }
});
