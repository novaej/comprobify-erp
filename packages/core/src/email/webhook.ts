import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Logger } from '@comprobify/config/logger';
import {
  and,
  EMAIL_DELIVERY_FROM,
  eq,
  inArray,
  isNull,
  or,
  schema,
  sql,
  type Database,
  type EmailDeliveryStatus,
  type Tx,
} from '@comprobify/db';
import { z } from 'zod';
import type { Clock } from '../kernel';

// ADR-066. What Mailgun posts for each event: its signature and the event, with the variables
// the message was sent with. Only what is read is checked; the rest is ignored.
const mailgunWebhook = z.object({
  signature: z.object({
    timestamp: z.string().regex(/^\d{1,12}$/),
    token: z.string().min(1).max(200),
    signature: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  'event-data': z.object({
    event: z.string().max(40),
    severity: z.string().max(20).optional(),
    timestamp: z.number().positive(),
    'user-variables': z.record(z.string(), z.unknown()).optional(),
  }),
});

// Mailgun retries a webhook for about eight hours, with the signature it first made, so an older
// one is refused rather than a retry. Replaying one inside the window changes nothing.
const SIGNATURE_MAX_AGE_SECONDS = 24 * 60 * 60;

// HMAC-SHA256 of timestamp and token under the webhook signing key, as Mailgun documents it.
export function mailgunSignatureValid(
  signingKey: string,
  signature: { timestamp: string; token: string; signature: string },
  now: Date,
): boolean {
  const age = now.getTime() / 1000 - Number(signature.timestamp);
  if (Math.abs(age) > SIGNATURE_MAX_AGE_SECONDS) return false;
  const expected = createHmac('sha256', signingKey)
    .update(signature.timestamp + signature.token)
    .digest();
  const given = Buffer.from(signature.signature, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// The events kept, and what they mean for the email. A temporary failure is Mailgun still
// trying; opens and clicks are not tracked.
function deliveryOf(event: string, severity: string | undefined): EmailDeliveryStatus | null {
  if (event === 'delivered') return 'DELIVERED';
  if (event === 'failed' && severity === 'permanent') return 'BOUNCED';
  if (event === 'complained') return 'COMPLAINED';
  return null;
}

export type MailgunOutcome = 'APPLIED' | 'IGNORED' | 'INVALID' | 'REFUSED';

// FR-DOC-11: a delivery event onto the email log row its `email-id` names, in the company its
// `tenant-id` names. Both were set by withEmailLog and are covered by the signature. Safe to
// receive twice or out of order (NFR-JOB-1).
export type EmailDeliveryApplied = {
  tenantId: string;
  documentId: string;
  status: EmailDeliveryStatus;
  at: Date;
};

export async function recordMailgunEvent(
  deps: {
    db: Pick<Database, 'withTenant'>;
    clock: Clock;
    logger: Pick<Logger, 'info' | 'warn'>;
    // In the same transaction, when the event changed the buyer's copy of a document: how the
    // webhooks module hears of it without this module knowing webhooks exist (ADR-069).
    onDocumentCopy?: (tx: Tx, applied: EmailDeliveryApplied) => Promise<void>;
  },
  signingKey: string,
  body: unknown,
): Promise<MailgunOutcome> {
  const parsed = mailgunWebhook.safeParse(body);
  const log = (outcome: MailgunOutcome, tenantId?: string) => {
    const fields = { event: 'email.webhook' as const, outcome, ...(tenantId ? { tenantId } : {}) };
    if (outcome === 'REFUSED' || outcome === 'INVALID')
      deps.logger.warn(`Mailgun webhook: ${outcome.toLowerCase()}`, fields);
    else deps.logger.info(`Mailgun webhook: ${outcome.toLowerCase()}`, fields);
    return outcome;
  };
  if (!parsed.success) return log('INVALID');
  const { signature, 'event-data': event } = parsed.data;
  if (!mailgunSignatureValid(signingKey, signature, deps.clock.now())) return log('REFUSED');

  const status = deliveryOf(event.event, event.severity);
  const variables = event['user-variables'] ?? {};
  const emailId = z.uuid().safeParse(variables['email-id']);
  const tenantId = z.uuid().safeParse(variables['tenant-id']);
  // An event we don't keep, or an email that isn't a company's (a sign-up link, the operator's).
  if (!status || !emailId.success || !tenantId.success) return log('IGNORED');

  const allowedFrom = EMAIL_DELIVERY_FROM[status];
  const known = allowedFrom.filter((from): from is EmailDeliveryStatus => from !== null);
  const { emailLog } = schema;
  const at = new Date(event.timestamp * 1000);
  const updated = await deps.db.withTenant({ tenantId: tenantId.data }, async (tx) => {
    const rows = await tx.db
      .update(emailLog)
      .set({ deliveryStatus: status, deliveryAt: at })
      .where(
        and(
          eq(emailLog.id, emailId.data),
          or(
            allowedFrom.includes(null) ? isNull(emailLog.deliveryStatus) : undefined,
            known.length > 0 ? inArray(emailLog.deliveryStatus, known) : undefined,
          ),
        ),
      )
      .returning({ id: emailLog.id, kind: emailLog.kind, documentId: emailLog.documentId });
    const copy = rows[0];
    if (copy?.kind === 'documentCopy' && copy.documentId && deps.onDocumentCopy)
      await deps.onDocumentCopy(tx, {
        tenantId: tenantId.data,
        documentId: copy.documentId,
        status,
        at,
      });
    return rows;
  });
  return log(updated.length > 0 ? 'APPLIED' : 'IGNORED', tenantId.data);
}

// What became of the newest email about a document, for its page (FR-DOC-11). Null when none was
// logged, as for one emailed before the log existed.
export async function documentEmailDelivery(
  tx: Tx,
  documentId: string,
): Promise<{ id: string; deliveryStatus: EmailDeliveryStatus | null; outcome: string } | null> {
  const { emailLog } = schema;
  const [row] = await tx.db
    .select({ id: emailLog.id, deliveryStatus: emailLog.deliveryStatus, outcome: emailLog.outcome })
    .from(emailLog)
    .where(eq(emailLog.documentId, documentId))
    .orderBy(sql`${emailLog.id} DESC`)
    .limit(1);
  return row ?? null;
}
