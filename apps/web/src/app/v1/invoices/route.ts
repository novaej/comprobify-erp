import { apiCreateInvoice, idempotencyKeyOf } from '@comprobify/core';
import { apiPost, reply } from '@/server/api';

export const dynamic = 'force-dynamic';

// 202: numbered, signed and queued for SRI; follow it at /v1/documents/{id} (ADR-067).
export const POST = apiPost(
  'POST /v1/invoices',
  async ({ ctx, db, runtime, body, idempotencyKey }) => {
    const issued = await apiCreateInvoice(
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
