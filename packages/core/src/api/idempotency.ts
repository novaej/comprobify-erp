import { createHash } from 'node:crypto';
import type { Logger } from '@comprobify/config/logger';
import type { Database, Tx } from '@comprobify/db';
import { DomainError, RETENTION, type ActorContext, type Clock } from '../kernel';
import { problemOf } from './problems';

// ADR-067: a POST with an Idempotency-Key answers once; the same key again within 24 hours gets
// that answer back, and with another request IDEMPOTENCY_CONFLICT. The first request claims the
// key before it runs, so two at once never both act: the second is told it is still running.
// Documents keep their own column (FR-DOC-2), which lasts as long as they do.

export type ApiAnswer = { status: number; body: unknown };

const KEY = /^[\x21-\x7e]{1,100}$/;
const WINDOW_MS = RETENTION.apiIdempotencyHours * 3_600_000;

export function idempotencyKeyOf(header: string | null): string | null {
  if (header === null) return null;
  if (!KEY.test(header))
    throw new DomainError(
      'IDEMPOTENCY_KEY_INVALID',
      'An Idempotency-Key is 1 to 100 printable characters, without spaces',
    );
  return header;
}

export async function withIdempotency(
  ctx: ActorContext,
  db: Database,
  key: string | null,
  request: { route: string; body: unknown },
  run: () => Promise<ApiAnswer>,
): Promise<ApiAnswer & { replayed: boolean }> {
  if (!key) return { ...(await run()), replayed: false };
  const hash = createHash('sha256')
    .update(JSON.stringify([request.route, request.body ?? null]))
    .digest('hex');
  const now = ctx.clock.now();
  const stale = new Date(now.getTime() - WINDOW_MS);
  const inCompany = <T>(fn: (tx: Tx) => Promise<T>) =>
    db.withTenant({ tenantId: ctx.tenantId }, fn);

  // Ours if new, if past its 24 hours, or if its first attempt failed on our side.
  const { rows: claimed } = await inCompany((tx) =>
    tx.executeSql(
      `INSERT INTO api_idempotency (tenant_id, key, request_hash, created_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (tenant_id, key) DO UPDATE
       SET request_hash = excluded.request_hash, status = NULL, body = NULL,
           created_at = excluded.created_at
       WHERE api_idempotency.created_at < $5
          OR (api_idempotency.status >= 500 AND api_idempotency.request_hash = excluded.request_hash)
     RETURNING key`,
      [ctx.tenantId, key, hash, now, stale],
    ),
  );
  if (claimed.length === 0) {
    const { rows } = await inCompany((tx) =>
      tx.executeSql<{ request_hash: string; status: number | null; body: unknown }>(
        `SELECT request_hash, status, body FROM api_idempotency WHERE tenant_id = $1 AND key = $2`,
        [ctx.tenantId, key],
      ),
    );
    const row = rows[0];
    if (!row || row.request_hash !== hash)
      throw new DomainError(
        'IDEMPOTENCY_CONFLICT',
        'This Idempotency-Key was used for a different request',
      );
    if (row.status === null)
      throw new DomainError(
        'IDEMPOTENCY_IN_PROGRESS',
        'A request with this Idempotency-Key is still running',
      );
    return { status: row.status, body: row.body, replayed: true };
  }

  const store = (answer: ApiAnswer) =>
    inCompany((tx) =>
      tx.executeSql(
        `UPDATE api_idempotency SET status = $3, body = $4 WHERE tenant_id = $1 AND key = $2`,
        [ctx.tenantId, key, answer.status, JSON.stringify(answer.body)],
      ),
    );
  let answer: ApiAnswer;
  try {
    answer = await run();
  } catch (error) {
    // A refused request is an answer too, and is kept; a failure of ours lets a retry run again.
    const problem = problemOf(error);
    await store(problem ? { status: problem.status, body: problem } : { status: 500, body: null });
    throw error;
  }
  await store(answer);
  return { ...answer, replayed: false };
}

export const API_IDEMPOTENCY_PRUNE_BATCH = 5_000;

// Nightly: answers past their 24 hours, through the one function allowed to delete them.
export async function pruneApiIdempotency(deps: {
  db: Database;
  clock: Clock;
  logger: Logger;
}): Promise<number> {
  // A minute past the window, so the database's own clock never sees it as too recent.
  const cutoff = new Date(deps.clock.now().getTime() - WINDOW_MS - 60_000);
  let deleted = 0;
  for (;;) {
    const batch = await deps.db.withSystem('delete API answers past their 24 hours', (tx) =>
      tx
        .executeSql<{ pruned: number }>('SELECT app_prune_api_idempotency($1, $2) AS pruned', [
          cutoff,
          API_IDEMPOTENCY_PRUNE_BATCH,
        ])
        .then(({ rows }) => rows[0]?.pruned ?? 0),
    );
    deleted += batch;
    if (batch < API_IDEMPOTENCY_PRUNE_BATCH) break;
  }
  if (deleted > 0)
    deps.logger.info(`Deleted ${deleted} stored API answers`, {
      event: 'retention.api_idempotency_pruned',
    });
  return deleted;
}
