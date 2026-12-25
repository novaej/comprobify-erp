import { apiVoidDocument, idempotencyKeyOf, withIdempotency } from '@comprobify/core';
import { apiPost, reply } from '@/server/api';

export const dynamic = 'force-dynamic';

const ROUTE = 'POST /v1/documents/{id}/void';

// Checks with SRI that the document was voided on its portal, then records it (FR-DOC-8).
export const POST = apiPost<{ id: string }>(
  ROUTE,
  async ({ ctx, db, runtime, params, body, idempotencyKey }) => {
    const answer = await withIdempotency(
      ctx,
      db,
      idempotencyKeyOf(idempotencyKey),
      { route: `${ROUTE} ${params.id}`, body },
      async () => ({
        status: 200,
        body: await apiVoidDocument(ctx, db, params.id, body, {
          sri: runtime.sri,
          jobs: runtime.jobs,
        }),
      }),
    );
    return reply(
      answer.status,
      answer.body,
      answer.replayed ? { 'Idempotent-Replayed': 'true' } : {},
    );
  },
);
