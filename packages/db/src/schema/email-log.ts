import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { oneOf } from './checks';
import { EMAIL_TEMPLATES } from './email-templates';

// ADR-065. What a company's email was: a template the platform writes, or one of the two the
// company sends in its own voice (the buyer's copy of a document, a purchase order).
export const EMAIL_LOG_KINDS = [...EMAIL_TEMPLATES, 'documentCopy', 'purchaseOrder'] as const;
export type EmailLogKind = (typeof EMAIL_LOG_KINDS)[number];

// What the provider did with it: took it, wrote it to the log (local), nothing (email off), or
// refused it or couldn't be reached.
export const EMAIL_OUTCOMES = ['SENT', 'LOGGED', 'SKIPPED', 'FAILED'] as const;
export type EmailOutcome = (typeof EMAIL_OUTCOMES)[number];

// What Mailgun says happened next, from its webhook.
export const EMAIL_DELIVERY_STATUSES = ['DELIVERED', 'BOUNCED', 'COMPLAINED'] as const;
export type EmailDeliveryStatus = (typeof EMAIL_DELIVERY_STATUSES)[number];
// Which status each may follow (null: none yet). Events can arrive out of order and twice, so a
// status only moves forward: a complaint after delivery, never delivered after a bounce. The
// webhook's update carries this in its WHERE, so a late or repeated event changes nothing.
export const EMAIL_DELIVERY_FROM: Record<
  EmailDeliveryStatus,
  readonly (EmailDeliveryStatus | null)[]
> = {
  DELIVERED: [null],
  BOUNCED: [null],
  COMPLAINED: [null, 'DELIVERED'],
};

// One row per attempt to send an email for a company. Written by the worker after the provider
// answers; the body is cleared after RETENTION.emailBodyDays and the row deleted after
// RETENTION.emailLogYears (ADR-065). No foreign keys: a twin reset keeps it, like the activity log.
export const emailLog = pgTable(
  'email_log',
  {
    // Made before the send, so Mailgun's webhook can name the row (ADR-065).
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid('tenant_id').notNull(),
    kind: text('kind', { enum: EMAIL_LOG_KINDS }).notNull(),
    recipient: text('recipient').notNull(),
    subject: text('subject').notNull(),
    // As sent, with any single-use link's token masked. Null once cleared.
    html: text('html'),
    bodyText: text('body_text'),
    // File names only; the files are the document's or the order's own.
    attachments: text('attachments')
      .array()
      .default(sql`'{}'::text[]`)
      .notNull(),
    outcome: text('outcome', { enum: EMAIL_OUTCOMES }).notNull(),
    // Why it failed, as the provider client put it: a status, never its body.
    error: text('error'),
    documentId: uuid('document_id'),
    purchaseOrderId: uuid('purchase_order_id'),
    deliveryStatus: text('delivery_status', { enum: EMAIL_DELIVERY_STATUSES }),
    deliveryAt: timestamp('delivery_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('email_log_kind_check', oneOf('kind', EMAIL_LOG_KINDS)),
    check('email_log_outcome_check', oneOf('outcome', EMAIL_OUTCOMES)),
    check(
      'email_log_delivery_status_check',
      sql`delivery_status IS NULL OR ${oneOf('delivery_status', EMAIL_DELIVERY_STATUSES)}`,
    ),
    // A company's list, newest first, page by page (NFR-PERF-4).
    index('email_log_tenant_id').on(table.tenantId, table.id),
    // The nightly prune walks every company's oldest rows.
    index('email_log_created_idx').on(table.createdAt),
    // A document's page asks what became of its buyer's copy (ADR-066).
    index('email_log_document_id')
      .on(table.tenantId, table.documentId)
      .where(sql`document_id IS NOT NULL`),
  ],
);
