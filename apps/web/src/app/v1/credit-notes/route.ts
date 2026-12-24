import { apiCreateCreditNote, idempotencyKeyOf } from '@comprobify/core';
import { apiPost, reply } from '@/server/api';

export const dynamic = 'force-dynamic';

export const POST = apiPost(
  'POST /v1/credit-notes',
  async ({ ctx, db, runtime, body, idempotencyKey }) => {
    const issued = await apiCreateCreditNote(
      ctx,
      db,
      body,
      idempotencyKeyOf(idempotencyKey),
      runtime.issueDeps,
    );
    return reply(202, issued.document, {
      Location: `/v1/documents/${issued.document.id}`,
      ...(issued.created ? {} : { 'Idempotent-Replayed': 'true' }),
    });
  },
);
