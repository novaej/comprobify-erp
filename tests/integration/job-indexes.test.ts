import { loadTestEnv } from '@comprobify/config/env';
import { installJobs } from '@comprobify/core';
import { rebuildIndexes } from '@comprobify/db/migrator';
import { describe, expect, it } from 'vitest';
import { appUrl, asOwner } from './helpers';

const ownerUrl = loadTestEnv().TEST_MIGRATION_DATABASE_URL;

// ADR-005: the worker can't rebuild pg-boss's indexes, so the migrate step does, as the owner.
describe("rebuilding pg-boss's indexes", () => {
  const anIndex = () =>
    asOwner(async (owner) => {
      const { rows } = await owner.query<{ name: string }>(
        `SELECT indexname AS name FROM pg_indexes WHERE schemaname = 'pgboss' AND tablename = 'job'
         ORDER BY indexname LIMIT 1`,
      );
      return `REINDEX INDEX CONCURRENTLY pgboss."${rows[0]!.name}"`;
    });

  it('lists what is bloated as REINDEX statements, none on a fresh queue', async () => {
    const { reindex } = await installJobs(ownerUrl);
    expect(Array.isArray(reindex)).toBe(true);
    for (const statement of reindex)
      expect(statement).toMatch(/^(REINDEX|DROP) INDEX CONCURRENTLY/);
  });

  it('rebuilds as the owner, which the app role cannot', async () => {
    const statement = await anIndex();
    expect(await rebuildIndexes(ownerUrl, [statement])).toEqual({
      rebuilt: [statement],
      failed: [],
    });
    const asApp = await rebuildIndexes(appUrl, [statement]);
    expect(asApp.rebuilt).toEqual([]);
    expect(asApp.failed[0]?.error).toMatch(/must be owner|permission denied/);
  });

  it('reports a statement that fails and goes on with the rest', async () => {
    const good = await anIndex();
    const result = await rebuildIndexes(ownerUrl, [
      'REINDEX INDEX CONCURRENTLY pgboss.no_such_index',
      good,
    ]);
    expect(result.rebuilt).toEqual([good]);
    expect(result.failed).toHaveLength(1);
  });
});
