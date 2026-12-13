import { describe, expect, it } from 'vitest';

import { openPostgresSnapshotStore } from '../src/postgresSnapshot';

const databaseUrl = process.env.DINGBANTONGSHI_TEST_DATABASE_URL;

(databaseUrl ? describe : describe.skip)('PostgreSQL snapshot store', () => {
  it('saves, loads and enforces a single writer', async () => {
    const first = await openPostgresSnapshotStore(databaseUrl!);
    try {
      await first.save({ tenants: [{ id: 't1' }], users: [] });
      expect(await first.load()).toEqual({ tenants: [{ id: 't1' }], users: [] });

      await expect(openPostgresSnapshotStore(databaseUrl!)).rejects.toThrow('snapshot lock');
    } finally {
      await first.close();
    }

    const second = await openPostgresSnapshotStore(databaseUrl!);
    try {
      expect(await second.load()).toEqual({ tenants: [{ id: 't1' }], users: [] });
    } finally {
      await second.close();
    }
  });
});
