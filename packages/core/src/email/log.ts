import type { Logger } from '@comprobify/config/logger';
import {
  and,
  EMAIL_DELIVERY_STATUSES,
  EMAIL_LOG_KINDS,
  EMAIL_OUTCOMES,
  eq,
  gte,
  ilike,
  lt,
  notInArray,
  or,
  schema,
  sql,
  type Database,
  type EmailDeliveryStatus,
  type EmailLogKind,
  type EmailOutcome,
  type SQL,
} from '@comprobify/db';
import { z } from 'zod';
import {
  addDays,
  addMonths,
  cursorInput,
  DomainError,
  ecuadorDate,
  keysetPage,
  requirePermission,
  RETENTION,
  startOfEcuadorDay,
  uuidv7,
  type ActorContext,
  type Clock,
  type CursorValue,
  type KeysetColumn,
  type KeysetPage,
} from '../kernel';
import type { EmailProvider, SendResult } from './provider';

const OUTCOME: Record<SendResult, EmailOutcome> = {
  sent: 'SENT',
  logged: 'LOGGED',
  skipped: 'SKIPPED',
};

// A single-use link (an invitation, any `token=` in a query) works only once, but a stored copy
// would let whoever reads the log use it first. The value is masked, in the text and in HTML.
export function maskTokens(body: string): string {
  return body.replaceAll(/([?&](?:amp;)?token=)[^&"'\s<>]+/g, '$1••••••');
}

// ADR-065: the outermost layer, so it records what the app asked to send, once per attempt, with
// how the provider answered. The row's id goes to Mailgun as a variable, for its webhook to name
// the row. A row that can't be written is a warning: the email itself has gone, and failing the
// job would send it again.
export function withEmailLog(
  provider: EmailProvider,
  db: Pick<Database, 'withTenant'>,
  logger: Pick<Logger, 'warn'>,
): EmailProvider {
  return {
    send: async (message) => {
      const tag = message.log;
      if (!tag) return provider.send(message);
      const id = uuidv7();
      const write = async (outcome: EmailOutcome, error?: string) => {
        try {
          await db.withTenant({ tenantId: tag.tenantId }, ({ db: tx }) =>
            tx.insert(schema.emailLog).values({
              id,
              tenantId: tag.tenantId,
              kind: tag.kind,
              recipient: message.to,
              subject: message.subject,
              html: maskTokens(message.html),
              bodyText: maskTokens(message.text),
              attachments: (message.attachments ?? []).map((file) => file.filename),
              outcome,
              error: error?.slice(0, 300) ?? null,
              documentId: tag.documentId ?? null,
              purchaseOrderId: tag.purchaseOrderId ?? null,
            }),
          );
        } catch {
          logger.warn('Email log: the row was not written', {
            event: 'email.log_failed',
            tenantId: tag.tenantId,
          });
        }
      };
      let result: SendResult;
      try {
        result = await provider.send({
          ...message,
          variables: { ...message.variables, 'email-id': id, 'tenant-id': tag.tenantId },
        });
      } catch (error) {
        // The provider client's own message: a status, never the provider's body.
        await write('FAILED', error instanceof Error ? error.message : 'Unknown error');
        throw error;
      }
      await write(OUTCOME[result]);
      return result;
    },
  };
}

// What the list's filter groups mean: the company's own two, invitations, and the notices.
export const EMAIL_LOG_GROUPS = ['DOCUMENT', 'ORDER', 'INVITATION', 'NOTICE'] as const;
export type EmailLogGroup = (typeof EMAIL_LOG_GROUPS)[number];
const GROUP_KINDS: Record<Exclude<EmailLogGroup, 'NOTICE'>, EmailLogKind> = {
  DOCUMENT: 'documentCopy',
  ORDER: 'purchaseOrder',
  INVITATION: 'invitation',
};
export const emailLogGroupOf = (kind: EmailLogKind): EmailLogGroup =>
  (Object.entries(GROUP_KINDS).find(([, value]) => value === kind)?.[0] as EmailLogGroup) ??
  'NOTICE';

export const EMAIL_LOG_SORTS = ['date', 'recipient'] as const;

export const emailLogFilters = z.object({
  outcome: z.enum(EMAIL_OUTCOMES).optional(),
  group: z.enum(EMAIL_LOG_GROUPS).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  // Recipient or subject.
  query: z.string().trim().max(100).optional(),
  after: cursorInput,
  before: cursorInput,
  sort: z.enum(EMAIL_LOG_SORTS).optional(),
  direction: z.enum(['asc', 'desc']).optional(),
});
export type EmailLogFilters = z.input<typeof emailLogFilters>;

export type EmailLogRow = {
  id: string;
  kind: EmailLogKind;
  recipient: string;
  subject: string;
  outcome: EmailOutcome;
  deliveryStatus: EmailDeliveryStatus | null;
  createdAt: Date;
};

export const EMAIL_LOG_PAGE_SIZE = 25;

// FR-NOT-1, FR-DOC-11 (ADR-065): the emails sent for the company in use, newest first.
export async function listEmailLog(
  ctx: ActorContext,
  db: Database,
  raw: EmailLogFilters = {},
): Promise<KeysetPage<EmailLogRow>> {
  requirePermission(ctx, 'emails.read');
  const filters = emailLogFilters.parse(raw);
  const { emailLog } = schema;
  const query = filters.query?.replaceAll(/[\\%_]/g, (c) => `\\${c}`);
  const noticeKinds = Object.values(GROUP_KINDS);
  const group: SQL | undefined =
    filters.group === undefined
      ? undefined
      : filters.group === 'NOTICE'
        ? notInArray(emailLog.kind, noticeKinds)
        : eq(emailLog.kind, GROUP_KINDS[filters.group]);
  const where = and(
    filters.outcome ? eq(emailLog.outcome, filters.outcome) : undefined,
    group,
    filters.from ? gte(emailLog.createdAt, startOfEcuadorDay(filters.from)) : undefined,
    filters.to ? lt(emailLog.createdAt, startOfEcuadorDay(addDays(filters.to, 1))) : undefined,
    query
      ? or(ilike(emailLog.recipient, `%${query}%`), ilike(emailLog.subject, `%${query}%`))
      : undefined,
  );
  // By id, a uuidv7 that grows with time and is exact, where a timestamp read back in JavaScript
  // loses its microseconds and would make the keyset skip rows.
  const direction: KeysetColumn['direction'] = filters.direction === 'asc' ? 'asc' : 'desc';
  const order: KeysetColumn[] =
    filters.sort === 'recipient'
      ? [
          { expr: sql`lower(${emailLog.recipient})`, direction },
          { expr: sql`${emailLog.id}`, direction: 'desc' },
        ]
      : [{ expr: sql`${emailLog.id}`, direction: filters.sort ? direction : 'desc' }];
  return db.withTenant({ tenantId: ctx.tenantId }, ({ db: tx }) =>
    keysetPage(
      order,
      filters,
      EMAIL_LOG_PAGE_SIZE,
      (seek, orderBy, limit) =>
        tx
          .select({
            id: emailLog.id,
            kind: emailLog.kind,
            recipient: emailLog.recipient,
            subject: emailLog.subject,
            outcome: emailLog.outcome,
            deliveryStatus: emailLog.deliveryStatus,
            createdAt: emailLog.createdAt,
          })
          .from(emailLog)
          .where(and(where, seek))
          .orderBy(...orderBy)
          .limit(limit),
      (row): CursorValue[] =>
        filters.sort === 'recipient' ? [row.recipient.toLowerCase(), row.id] : [row.id],
    ),
  );
}

export type EmailLogDetail = EmailLogRow & {
  // Null once cleared, after RETENTION.emailBodyDays.
  html: string | null;
  bodyText: string | null;
  attachments: string[];
  error: string | null;
  documentId: string | null;
  purchaseOrderId: string | null;
  deliveryAt: Date | null;
};

export async function emailLogDetail(
  ctx: ActorContext,
  db: Database,
  rawId: string,
): Promise<EmailLogDetail> {
  requirePermission(ctx, 'emails.read');
  const id = z.uuid().safeParse(rawId);
  if (!id.success) throw new DomainError('NOT_FOUND', 'No such email');
  const [row] = await db.withTenant({ tenantId: ctx.tenantId }, ({ db: tx }) =>
    tx
      .select({
        id: schema.emailLog.id,
        kind: schema.emailLog.kind,
        recipient: schema.emailLog.recipient,
        subject: schema.emailLog.subject,
        outcome: schema.emailLog.outcome,
        deliveryStatus: schema.emailLog.deliveryStatus,
        deliveryAt: schema.emailLog.deliveryAt,
        createdAt: schema.emailLog.createdAt,
        html: schema.emailLog.html,
        bodyText: schema.emailLog.bodyText,
        attachments: schema.emailLog.attachments,
        error: schema.emailLog.error,
        documentId: schema.emailLog.documentId,
        purchaseOrderId: schema.emailLog.purchaseOrderId,
      })
      .from(schema.emailLog)
      .where(eq(schema.emailLog.id, id.data)),
  );
  if (!row) throw new DomainError('NOT_FOUND', 'No such email');
  return row;
}

export const EMAIL_PRUNE_BATCH = 5000;

// ADR-065: bodies cleared after RETENTION.emailBodyDays (an update the row's trigger allows),
// rows deleted after RETENTION.emailLogYears through app_prune_email_log, the only way the app
// role may. In batches; safe to run again (NFR-JOB-1).
export async function pruneEmailLog(deps: {
  db: Database;
  clock: Clock;
  logger: Logger;
}): Promise<{ cleared: number; deleted: number }> {
  const today = ecuadorDate(deps.clock.now());
  const bodyCutoff = startOfEcuadorDay(addDays(today, -RETENTION.emailBodyDays));
  const rowCutoff = startOfEcuadorDay(addMonths(today, -12 * RETENTION.emailLogYears));
  let cleared = 0;
  for (;;) {
    const batch = await deps.db.withSystem('clear the email bodies past their retention', (tx) =>
      tx
        .executeSql<{ id: string }>(
          `UPDATE email_log SET html = NULL, body_text = NULL
           WHERE id IN (
             SELECT id FROM email_log
             WHERE (html IS NOT NULL OR body_text IS NOT NULL) AND created_at < $1
             ORDER BY created_at LIMIT $2)
           RETURNING id`,
          [bodyCutoff, EMAIL_PRUNE_BATCH],
        )
        .then(({ rows }) => rows.length),
    );
    cleared += batch;
    if (batch < EMAIL_PRUNE_BATCH) break;
  }
  let deleted = 0;
  for (;;) {
    const batch = await deps.db.withSystem('delete the email log past its retention', (tx) =>
      tx
        .executeSql<{ pruned: number }>('SELECT app_prune_email_log($1, $2) AS pruned', [
          rowCutoff,
          EMAIL_PRUNE_BATCH,
        ])
        .then(({ rows }) => rows[0]?.pruned ?? 0),
    );
    deleted += batch;
    if (batch < EMAIL_PRUNE_BATCH) break;
  }
  if (cleared > 0 || deleted > 0)
    deps.logger.info(
      `Email log: cleared ${cleared} bodies older than ${RETENTION.emailBodyDays} days, deleted ${deleted} rows older than ${RETENTION.emailLogYears} years`,
      { event: 'retention.email_log_pruned' },
    );
  return { cleared, deleted };
}

export { EMAIL_DELIVERY_STATUSES, EMAIL_LOG_KINDS, EMAIL_OUTCOMES };
