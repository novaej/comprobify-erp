import type { Logger } from '@comprobify/config/logger';
import type { Database } from '@comprobify/db';
import { RETENTION, type Clock } from '../kernel';

export const WEBHOOK_PRUNE_BATCH = 5_000;

// Nightly: events past their 30 days, with their deliveries and tries, through the one function
// allowed to delete them (ADR-069).
export async function pruneWebhooks(deps: {
  db: Database;
  clock: Clock;
  logger: Pick<Logger, 'info'>;
}): Promise<number> {
  // A minute past the window, so the database's own clock never sees it as too recent.
  const cutoff = new Date(deps.clock.now().getTime() - RETENTION.webhookDays * 86_400_000 - 60_000);
  let deleted = 0;
  for (;;) {
    const batch = await deps.db.withSystem('delete webhook events past their 30 days', (tx) =>
      tx
        .executeSql<{ pruned: number }>('SELECT app_prune_webhooks($1, $2) AS pruned', [
          cutoff,
          WEBHOOK_PRUNE_BATCH,
        ])
        .then(({ rows }) => rows[0]?.pruned ?? 0),
    );
    deleted += batch;
    if (batch < WEBHOOK_PRUNE_BATCH) break;
  }
  if (deleted > 0)
    deps.logger.info(`Deleted ${deleted} webhook events`, { event: 'retention.webhooks_pruned' });
  return deleted;
}
