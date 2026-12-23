import type { Logger } from '@comprobify/config/logger';
import { AUDIT_CATEGORIES, type Database } from '@comprobify/db';
import { addMonths, ecuadorDate, RETENTION, startOfEcuadorDay, type Clock } from '../kernel';

// ADR-064: activity older than its category's period, deleted by app_prune_audit_events, the
// only way the app role may. ACCOUNT goes after 2 years, OPERATIONS after 7, the tax period of
// the documents it backs. In batches; safe to run again (NFR-JOB-1).
export const AUDIT_PRUNE_BATCH = 5000;

export async function pruneAuditEvents(deps: {
  db: Database;
  clock: Clock;
  logger: Logger;
}): Promise<number> {
  const today = ecuadorDate(deps.clock.now());
  let total = 0;
  for (const category of AUDIT_CATEGORIES) {
    const years = RETENTION.auditYears[category === 'ACCOUNT' ? 'account' : 'operations'];
    const cutoff = startOfEcuadorDay(addMonths(today, -12 * years));
    let pruned = 0;
    for (;;) {
      const batch = await deps.db.withSystem(
        'delete the activity past its retention',
        async (tx) => {
          const { rows } = await tx.executeSql<{ pruned: number }>(
            'SELECT app_prune_audit_events($1, $2, $3) AS pruned',
            [category, cutoff, AUDIT_PRUNE_BATCH],
          );
          return rows[0]?.pruned ?? 0;
        },
      );
      pruned += batch;
      if (batch < AUDIT_PRUNE_BATCH) break;
    }
    if (pruned > 0)
      deps.logger.info(`Deleted ${pruned} ${category} events older than ${years} years`, {
        event: 'retention.audit_pruned',
      });
    total += pruned;
  }
  return total;
}
