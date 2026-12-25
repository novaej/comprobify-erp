import type { Logger } from '@comprobify/config/logger';
import type { Database } from '@comprobify/db';
import { RETENTION, type Clock } from '../kernel';

export const ASSISTANT_PRUNE_BATCH = 5_000;

// Nightly: an assistant's previews past their 30 days, confirmed or not, through the one
// function allowed to delete them (ADR-074). What they did is in the documents and the log.
export async function pruneAssistantConfirmations(deps: {
  db: Database;
  clock: Clock;
  logger: Pick<Logger, 'info'>;
}): Promise<number> {
  // A minute past the window, so the database's own clock never sees it as too recent.
  const cutoff = new Date(
    deps.clock.now().getTime() - RETENTION.assistantConfirmationDays * 86_400_000 - 60_000,
  );
  let deleted = 0;
  for (;;) {
    const batch = await deps.db.withSystem(
      'delete assistant confirmations past their 30 days',
      (tx) =>
        tx
          .executeSql<{ pruned: number }>(
            'SELECT app_prune_assistant_confirmations($1, $2) AS pruned',
            [cutoff, ASSISTANT_PRUNE_BATCH],
          )
          .then(({ rows }) => rows[0]?.pruned ?? 0),
    );
    deleted += batch;
    if (batch < ASSISTANT_PRUNE_BATCH) break;
  }
  if (deleted > 0)
    deps.logger.info(`Deleted ${deleted} assistant confirmations`, {
      event: 'retention.assistant_confirmations_pruned',
    });
  return deleted;
}
