import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';

const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));

// Owner role only. A held lock fails fast instead of queueing traffic (lesson 12).
export async function runMigrations(connectionString: string): Promise<void> {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query(`SET lock_timeout = '5s'`);
    await migrate(drizzle({ client }), { migrationsFolder });
  } finally {
    await client.end();
  }
}

export type IndexRebuild = { rebuilt: string[]; failed: { statement: string; error: string }[] };

// pg-boss's own REINDEX statements (ADR-005), run as the owner since the app role owns no
// tables. CONCURRENTLY can't run in a transaction, so each goes alone; one that waits on a lock
// or fails is reported and left for the next deploy, never failing this one.
export async function rebuildIndexes(
  connectionString: string,
  statements: readonly string[],
): Promise<IndexRebuild> {
  const result: IndexRebuild = { rebuilt: [], failed: [] };
  if (statements.length === 0) return result;
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query(`SET lock_timeout = '5s'`);
    await client.query(`SET statement_timeout = '5min'`);
    for (const statement of statements) {
      try {
        // eslint-disable-next-line no-restricted-syntax -- pg-boss builds these from index names in the catalog
        await client.query(statement);
        result.rebuilt.push(statement);
      } catch (err) {
        result.failed.push({ statement, error: err instanceof Error ? err.message : String(err) });
      }
    }
  } finally {
    await client.end();
  }
  return result;
}
