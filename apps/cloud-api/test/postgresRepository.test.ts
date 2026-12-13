import { fileURLToPath } from 'node:url';

import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { generateSigningKeyPair } from '@dingbantongshi/cloud-domain';

import { openPostgresRepository, type PostgresRepository } from '../src/postgresRepository';
import { CloudStore } from '../src/store';

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();
const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));

const TABLES = [
  'dingbantongshi_artifacts',
  'dingbantongshi_workflow_releases',
  'dingbantongshi_slo_configs',
  'dingbantongshi_queue_items',
  'dingbantongshi_work_queues',
  'dingbantongshi_robots',
  'dingbantongshi_robot_groups',
  'dingbantongshi_shared_elements',
  'dingbantongshi_user_permission_overrides',
  'dingbantongshi_custom_roles',
  'dingbantongshi_role_policies',
  'dingbantongshi_sso_configs',
  'dingbantongshi_scim_configs',
  'dingbantongshi_drafts',
  'dingbantongshi_crash_reports',
  'dingbantongshi_client_sessions',
  'dingbantongshi_execution_summaries',
  'dingbantongshi_content_packages',
  'dingbantongshi_licenses',
  'dingbantongshi_devices',
  'dingbantongshi_users',
  'dingbantongshi_audit_events',
  'dingbantongshi_cloud_events',
  'dingbantongshi_leads',
  'dingbantongshi_download_events',
  'dingbantongshi_tenants',
];

describe.skipIf(!databaseUrl)('PostgreSQL relational repository', () => {
  let repository: PostgresRepository;
  let pool: Pool;

  beforeAll(async () => {
    if (!databaseUrl) return;
    repository = await openPostgresRepository(databaseUrl, migrationsDir);
    pool = new Pool({ connectionString: databaseUrl, max: 2 });
    await pool.query(`truncate ${TABLES.join(', ')} cascade`);
  });

  async function cleanupRlsRole(): Promise<void> {
    await pool
      .query('revoke all on all tables in schema public from dingbantongshi_rls_test')
      .catch(() => {});
    await pool.query('revoke usage on schema public from dingbantongshi_rls_test').catch(() => {});
    await pool.query('drop role if exists dingbantongshi_rls_test').catch(() => {});
  }

  afterAll(async () => {
    if (!databaseUrl) return;
    await pool.query(`truncate ${TABLES.join(', ')} cascade`);
    await repository.close();
    await pool.end();
  });

  function index<T>(
    rows: T[],
    key: (row: T) => string = (row) => String((row as { id?: string }).id),
  ): Record<string, T> {
    return Object.fromEntries(rows.map((row) => [key(row), row]));
  }

  function seededStore(): CloudStore {
    const store = new CloudStore(generateSigningKeyPair());
    store.seed();
    store.tenants.push({
      id: 'tenant-other',
      name: 'Other Tenant',
      status: 'active',
      plan: 'professional',
      seats: 5,
      artifactRetentionDays: 30,
      createdAt: store.now(),
    });
    store.users.push({
      id: 'user-other-owner',
      tenantId: 'tenant-other',
      email: 'owner@other.example',
      name: 'Other Owner',
      role: 'owner',
      passwordHash: 'hash',
      status: 'active',
    });
    store.sloConfigs.push({
      tenantId: 'tenant-yunfan',
      successRateTarget: 0.95,
      p95DurationMs: 90_000,
      maxQueueWaitMs: 45_000,
      webhookUrl: 'https://example.com/slo',
      webhookSecretCiphertext: null,
      enabled: true,
      alertCooldownMs: 900000,
      lastAlertAt: null,
      lastAlertFingerprint: null,
      lastAlertStatus: null,
      lastAlertError: null,
      updatedAt: store.now(),
      updatedBy: 'owner@yunfan.example',
    });
    store.artifacts.push({
      id: 'artifact-test',
      tenantId: 'tenant-yunfan',
      deviceId: 'device-yunfan-finance',
      summaryId: store.summaries[0]?.id ?? null,
      kind: 'screenshot',
      idempotencyKey: null,
      redaction: 'none',
      redactedAt: null,
      redactedBy: null,
      filename: 'failure.png',
      contentType: 'image/png',
      size: 4,
      sha256: 'abc',
      storageKey: 'tenant-yunfan/device-yunfan-finance/artifact-test',
      createdAt: store.now(),
    });
    return store;
  }

  it('round-trips the full store and keeps tenant data intact', async () => {
    const store = seededStore();
    await repository.save(store.snapshot());
    const loaded = await repository.load();
    expect(loaded).not.toBeNull();
    if (!loaded) return;

    expect(loaded.tenants).toEqual(store.tenants);
    expect(index(loaded.users)).toEqual(index(store.users));
    expect(index(loaded.devices)).toEqual(index(store.devices));
    expect(index(loaded.licenses)).toEqual(index(store.licenses));
    expect(index(loaded.summaries)).toEqual(index(store.summaries));
    expect(index(loaded.robotGroups)).toEqual(index(store.robotGroups));
    expect(index(loaded.robots)).toEqual(index(store.robots));
    expect(index(loaded.workQueues)).toEqual(index(store.workQueues));
    expect(index(loaded.queueItems)).toEqual(index(store.queueItems));
    expect(index(loaded.artifacts)).toEqual(index(store.artifacts));
    expect(index(loaded.sloConfigs, (row) => row.tenantId)).toEqual(
      index(store.sloConfigs, (row) => row.tenantId),
    );
    expect(index(loaded.rolePolicies, (row) => `${row.tenantId}:${row.role}`)).toEqual(
      index(store.rolePolicies, (row) => `${row.tenantId}:${row.role}`),
    );
    expect(index(loaded.ssoConfigs, (row) => row.tenantId)).toEqual(
      index(store.ssoConfigs, (row) => row.tenantId),
    );
    expect(index(loaded.scimConfigs, (row) => row.tenantId)).toEqual(
      index(store.scimConfigs, (row) => row.tenantId),
    );
    expect(loaded.nextEventId).toBe(store.snapshot().nextEventId);
    expect(loaded.events.map((event) => event.id)).toEqual(store.events.map((event) => event.id));
    expect(loaded.audit).toHaveLength(store.audit.length);
  });

  it('persists inserts, updates and deletes', async () => {
    const store = seededStore();
    await repository.save(store.snapshot());

    const second = new CloudStore(generateSigningKeyPair());
    second.restore((await repository.load()) as ReturnType<CloudStore['snapshot']>);
    second.devices.push({
      id: 'device-extra',
      tenantId: 'tenant-yunfan',
      userId: 'user-yunfan-owner',
      name: 'Extra PC',
      version: '1.0.0',
      status: 'pending',
      lastSeenAt: null,
      createdAt: second.now(),
    });
    second.leads.push({
      id: 'lead-extra',
      name: 'Lead',
      email: 'lead@example.com',
      company: '',
      message: '',
      sourcePage: '/',
      utmSource: '',
      utmMedium: '',
      utmCampaign: '',
      createdAt: second.now(),
    });
    await repository.save(second.snapshot());

    const loaded = await repository.load();
    expect(loaded?.devices.some((device) => device.id === 'device-extra')).toBe(true);
    expect(loaded?.leads.some((lead) => lead.id === 'lead-extra')).toBe(true);

    const third = new CloudStore(generateSigningKeyPair());
    third.restore(loaded as ReturnType<CloudStore['snapshot']>);
    third.devices = third.devices.filter((device) => device.id !== 'device-extra');
    await repository.save(third.snapshot());

    const final = await repository.load();
    expect(final?.devices.some((device) => device.id === 'device-extra')).toBe(false);
    expect(final?.leads.some((lead) => lead.id === 'lead-extra')).toBe(true);
  });

  it('enforces tenant isolation through row-level security', async () => {
    const store = seededStore();
    await repository.save(store.snapshot());

    await cleanupRlsRole();
    await pool.query('create role dingbantongshi_rls_test');
    await pool.query('grant usage on schema public to dingbantongshi_rls_test');
    await pool.query('grant select on all tables in schema public to dingbantongshi_rls_test');

    const client = await pool.connect();
    try {
      await client.query('set role dingbantongshi_rls_test');
      await client.query("select set_config('app.tenant_id', 'tenant-yunfan', false)");
      const tenants = await client.query<{ id: string }>('select id from dingbantongshi_tenants');
      expect(tenants.rows.map((row) => row.id)).toEqual(['tenant-yunfan']);
      const users = await client.query<{ id: string }>(
        'select id from dingbantongshi_users order by id',
      );
      expect(users.rows.map((row) => row.id)).not.toContain('user-other-owner');
      expect(users.rows.map((row) => row.id)).toContain('user-yunfan-owner');

      await client.query("select set_config('app.tenant_id', 'tenant-other', false)");
      const otherUsers = await client.query<{ id: string }>(
        'select id from dingbantongshi_users order by id',
      );
      expect(otherUsers.rows.map((row) => row.id)).toContain('user-other-owner');
      expect(otherUsers.rows.map((row) => row.id)).not.toContain('user-yunfan-owner');
    } finally {
      await client.query('reset role');
      client.release();
      await cleanupRlsRole();
    }
  });
  it('offers the legacy snapshot for one-time import', async () => {
    await pool.query(`truncate ${TABLES.join(', ')} cascade`);
    await pool.query(`
      create table if not exists dingbantongshi_store_snapshot (
        id smallint primary key,
        snapshot jsonb not null,
        updated_at timestamptz not null default now(),
        constraint dingbantongshi_store_snapshot_single_row check (id = 1)
      )
    `);
    const store = seededStore();
    await pool.query(
      `insert into dingbantongshi_store_snapshot (id, snapshot) values (1, $1::jsonb)
       on conflict (id) do update set snapshot = excluded.snapshot`,
      [JSON.stringify(store.snapshot())],
    );

    expect(await repository.load()).toBeNull();
    const legacy = (await repository.loadLegacySnapshot()) as {
      tenants?: Array<{ id?: string }>;
    } | null;
    expect(legacy?.tenants?.[0]?.id).toBe('tenant-yunfan');

    await pool.query('drop table dingbantongshi_store_snapshot');
    expect(await repository.loadLegacySnapshot()).toBeNull();
  });
});
