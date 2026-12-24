import { and, gte, inArray, schema, sql, type Database, type Tx } from '@comprobify/db';
import type { Logger } from '@comprobify/config/logger';
import {
  addDays,
  addMonths,
  ecuadorDate,
  RETENTION,
  type ActorContext,
  type Clock,
} from '../kernel';

// ADR-067: one count a key a day, by how its requests ended, for the Integraciones page.
export async function recordApiRequest(
  ctx: ActorContext,
  db: Database,
  status: number,
): Promise<void> {
  if (!ctx.apiKeyId) return;
  const column = status >= 500 ? 'failed' : status >= 400 ? 'refused' : 'succeeded';
  const day = ecuadorDate(ctx.clock.now());
  const { apiKeyUsage } = schema;
  await db.withTenant({ tenantId: ctx.tenantId }, ({ db: tx }) =>
    tx
      .insert(apiKeyUsage)
      .values({ tenantId: ctx.tenantId, apiKeyId: ctx.apiKeyId, day, [column]: 1 })
      .onConflictDoUpdate({
        target: [apiKeyUsage.tenantId, apiKeyUsage.apiKeyId, apiKeyUsage.day],
        set: { [column]: sql`${apiKeyUsage[column]} + 1` },
      }),
  );
}

// Each key's requests over the last 30 days, today included, inside the caller's transaction.
export async function apiRequestsLast30Days(
  tx: Tx['db'],
  keyIds: string[],
  today: string,
): Promise<Map<string, number>> {
  if (keyIds.length === 0) return new Map();
  const { apiKeyUsage } = schema;
  const rows = await tx
    .select({
      apiKeyId: apiKeyUsage.apiKeyId,
      total: sql<number>`sum(${apiKeyUsage.succeeded} + ${apiKeyUsage.refused} + ${apiKeyUsage.failed})::int`,
    })
    .from(apiKeyUsage)
    .where(and(inArray(apiKeyUsage.apiKeyId, keyIds), gte(apiKeyUsage.day, addDays(today, -29))))
    .groupBy(apiKeyUsage.apiKeyId);
  return new Map(rows.map((row) => [row.apiKeyId, row.total]));
}

export const API_USAGE_PRUNE_BATCH = 5_000;

// Nightly: the counts past their retention, in batches, through the one function allowed to delete.
export async function pruneApiUsage(deps: {
  db: Database;
  clock: Clock;
  logger: Logger;
}): Promise<number> {
  const cutoff = addMonths(ecuadorDate(deps.clock.now()), -12 * RETENTION.apiUsageYears);
  let deleted = 0;
  for (;;) {
    const batch = await deps.db.withSystem(
      'delete the API usage counts past their retention',
      (tx) =>
        tx
          .executeSql<{ pruned: number }>('SELECT app_prune_api_key_usage($1, $2) AS pruned', [
            cutoff,
            API_USAGE_PRUNE_BATCH,
          ])
          .then(({ rows }) => rows[0]?.pruned ?? 0),
    );
    deleted += batch;
    if (batch < API_USAGE_PRUNE_BATCH) break;
  }
  if (deleted > 0)
    deps.logger.info(`Deleted ${deleted} API usage counts`, {
      event: 'retention.api_usage_pruned',
    });
  return deleted;
}
