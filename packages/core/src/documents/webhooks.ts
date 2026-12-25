import type { Logger } from '@comprobify/config/logger';
import { eq, schema, type Database, type Tx, type WebhookEventType } from '@comprobify/db';
import { recordMailgunEvent, type MailgunOutcome } from '../email';
import type { Clock } from '../kernel';
import { emitWebhookEvent, type WebhookJobs } from '../webhooks';
import { documentNumber } from './number';

type Row = typeof schema.documents.$inferSelect;

// ADR-069: what an event says about a document. Enough to match it on the integrator's side and
// decide whether to fetch it (GET /v1/documents/{id}); no buyer, no lines.
export const documentWebhookData = (row: Row) => ({
  id: row.id,
  type: row.documentType,
  number: documentNumber(row),
  accessKey: row.accessKey,
  status: row.status,
  issueDate: row.issueDate,
  total: row.total,
  externalReference: row.externalReference,
});

// The event for a document's change, in the transaction that made it.
export const documentWebhook = (
  jobs: WebhookJobs,
  tx: Tx,
  row: Row,
  type: WebhookEventType,
  now: Date,
  extra: Record<string, unknown> = {},
) =>
  emitWebhookEvent(jobs, tx, {
    tenantId: row.tenantId,
    type,
    data: { ...documentWebhookData(row), ...extra },
    now,
  });

// ADR-066 and ADR-069: Mailgun's event onto the email log, and when it says the buyer's copy of a
// document arrived or bounced, the event for the integrator, in the same transaction.
export function recordMailgunEventWithWebhooks(
  deps: {
    db: Database;
    jobs: WebhookJobs;
    clock: Clock;
    logger: Pick<Logger, 'info' | 'warn'>;
  },
  signingKey: string,
  body: unknown,
): Promise<MailgunOutcome> {
  return recordMailgunEvent(
    {
      ...deps,
      onDocumentCopy: async (tx, applied) => {
        if (applied.status === 'COMPLAINED') return;
        const [row] = await tx.db
          .select()
          .from(schema.documents)
          .where(eq(schema.documents.id, applied.documentId));
        if (!row) return;
        await documentWebhook(
          deps.jobs,
          tx,
          row,
          applied.status === 'DELIVERED' ? 'document.email_delivered' : 'document.email_bounced',
          deps.clock.now(),
          { emailAt: applied.at.toISOString() },
        );
      },
    },
    signingKey,
    body,
  );
}
