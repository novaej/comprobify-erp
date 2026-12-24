import { apiResendDocument, idempotencyKeyOf, withIdempotency } from '@comprobify/core';
import { apiPost, reply } from '@/server/api';

export const dynamic = 'force-dynamic';

const ROUTE = 'POST /v1/documents/{id}/email';

// The buyer's copy again, queued (FR-DOC-11).
export const POST = apiPost<{ id: string }>(
  ROUTE,
  async ({ ctx, db, runtime, params, body, idempotencyKey }) => {
    const answer = await withIdempotency(
      ctx,
      db,
      idempotencyKeyOf(idempotencyKey),
      { route: `${ROUTE} ${params.id}`, body },
      async () => ({
        status: 202,
        body: await apiResendDocument(ctx, db, params.id, { jobs: runtime.jobs }),
      }),
    );
    return reply(
      answer.status,
      answer.body,
      answer.replayed ? { 'Idempotent-Replayed': 'true' } : {},
    );
  },
);
