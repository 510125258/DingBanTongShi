import { Pool, type PoolClient } from 'pg';

const ADVISORY_LOCK_KEY = 72_461_935;

/**
 * Snapshot persistence for a single Cloud API instance.
 *
 * The whole in-memory store is written to one JSONB row after mutations. The
 * advisory lock held for the process lifetime prevents two API processes from
 * overwriting each other's snapshots. This is intentionally a snapshot
 * adapter, not the relational repository described by migrations/0001_init.sql.
 */
export interface PostgresSnapshotStore {
  load(): Promise<unknown | null>;
  save(snapshot: unknown): Promise<void>;
  close(): Promise<void>;
}

export async function openPostgresSnapshotStore(
  databaseUrl: string,
): Promise<PostgresSnapshotStore> {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 4,
    connectionTimeoutMillis: 10_000,
  });
  let lockClient: PoolClient | undefined;
  try {
    lockClient = await pool.connect();
    const lock = await lockClient.query<{ locked: boolean }>(
      'select pg_try_advisory_lock($1) as locked',
      [ADVISORY_LOCK_KEY],
    );
    if (!lock.rows[0]?.locked) {
      throw new Error(
        'another DingBanTongShi Cloud API instance holds the PostgreSQL snapshot lock',
      );
    }
    await lockClient.query(`
      create table if not exists dingbantongshi_store_snapshot (
        id smallint primary key,
        snapshot jsonb not null,
        updated_at timestamptz not null default now(),
        constraint dingbantongshi_store_snapshot_single_row check (id = 1)
      )
    `);
  } catch (error) {
    if (lockClient) {
      lockClient.release();
    }
    await pool.end().catch(() => {});
    throw error;
  }

  return {
    async load() {
      const result = await pool.query<{ snapshot: unknown }>(
        'select snapshot from dingbantongshi_store_snapshot where id = 1',
      );
      return result.rows[0]?.snapshot ?? null;
    },
    async save(snapshot: unknown) {
      await pool.query(
        `insert into dingbantongshi_store_snapshot (id, snapshot, updated_at)
         values (1, $1::jsonb, now())
         on conflict (id) do update set snapshot = excluded.snapshot, updated_at = now()`,
        [JSON.stringify(snapshot)],
      );
    },
    async close() {
      try {
        if (lockClient) {
          await lockClient.query('select pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]);
          lockClient.release();
          lockClient = undefined;
        }
        await pool.end();
      } catch {
        // Shutdown is best effort; the session lock is released when the
        // connection closes even if the explicit unlock fails.
      }
    },
  };
}
