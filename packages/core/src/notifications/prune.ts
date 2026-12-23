import type { Logger } from '@comprobify/config/logger';
import type { Database } from '@comprobify/db';
import { addDays, ecuadorDate, RETENTION, startOfEcuadorDay, type Clock } from '../kernel';

// ADR-064: in-app notifications older than the retention period, a company's and the platform's,
// with who read them. Deleted by app_prune_notifications, the only way the app role may; in
// batches, so one night's work never holds a long lock. Safe to run again (NFR-JOB-1).
export const NOTIFICATION_PRUNE_BATCH = 5000;

export async function pruneNotifications(deps: {
  db: Database;
  clock: Clock;
  logger: Logger;
}): Promise<number> {
  const cutoff = startOfEcuadorDay(
    addDays(ecuadorDate(deps.clock.now()), -RETENTION.notificationDays),
  );
  let pruned = 0;
  for (;;) {
    const batch = await deps.db.withSystem(
      'delete the notifications past their retention',
      async (tx) => {
        const { rows } = await tx.executeSql<{ pruned: number }>(
          'SELECT app_prune_notifications($1, $2) AS pruned',
          [cutoff, NOTIFICATION_PRUNE_BATCH],
        );
        return rows[0]?.pruned ?? 0;
      },
    );
    pruned += batch;
    // Each table takes up to a batch: less than one in all means neither was full.
    if (batch < NOTIFICATION_PRUNE_BATCH) break;
  }
  if (pruned > 0)
    deps.logger.info(
      `Deleted ${pruned} notifications older than ${RETENTION.notificationDays} days`,
      { event: 'retention.notifications_pruned' },
    );
  return pruned;
}
