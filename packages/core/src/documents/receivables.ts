import { and, eq, inArray, schema, sql, type Tx } from '@comprobify/db';
import { addDays, addMonths, Dec, DomainError, type ActorContext } from '../kernel';
import { documentNumber } from './queries';

// FR-SAL-10 (ADR-024): what the receivables module needs to know about invoices, so it never
// reads their tables. An invoice is owed once SRI authorizes it, for its total less the
// authorized credit notes made against it.

export type ReceivableInvoice = {
  id: string;
  number: string;
  issueDate: string;
  // When the last of the invoice's terms ends; its issue date when it states none.
  dueDate: string;
  clientId: string | null;
  buyerName: string;
  buyerIdentification: string;
  total: string;
  // Authorized credit notes, which reduce what is owed.
  credited: string;
};

// What a balance needs, never the XML: the aging report reads every authorized invoice.
const COLUMNS = {
  id: schema.documents.id,
  revision: schema.documents.revision,
  documentType: schema.documents.documentType,
  status: schema.documents.status,
  series: schema.documents.series,
  sequential: schema.documents.sequential,
  issueDate: schema.documents.issueDate,
  clientId: schema.documents.clientId,
  buyerName: schema.documents.buyerName,
  buyerIdentification: schema.documents.buyerIdentification,
  total: schema.documents.total,
};
type Row = {
  id: string;
  revision: number;
  series: string;
  sequential: number;
  issueDate: string;
  clientId: string | null;
  buyerName: string;
  buyerIdentification: string;
  total: string;
};

// One array parameter, however many invoices: a list of parameters stops at Postgres's 65,535.
const anyOf = (ids: string[]) => sql`ANY(${sql.param(ids)}::uuid[])`;

// An invoice's due date from the longest plazo of its payment lines (ADR-024).
export async function dueDates(tx: Tx, rows: Row[]): Promise<Map<string, string>> {
  const { documentPayments } = schema;
  const due = new Map(rows.map((row) => [row.id, row.issueDate]));
  if (rows.length === 0) return due;
  const terms = await tx.db
    .select({
      documentId: documentPayments.documentId,
      revision: documentPayments.revision,
      term: documentPayments.term,
      termUnit: documentPayments.termUnit,
    })
    .from(documentPayments)
    .where(
      and(
        sql`${documentPayments.documentId} = ${anyOf(rows.map((row) => row.id))}`,
        sql`${documentPayments.term} IS NOT NULL`,
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const entry of terms) {
    const row = byId.get(entry.documentId)!;
    if (entry.revision !== row.revision || entry.term === null) continue;
    const at =
      entry.termUnit === 'meses'
        ? addMonths(row.issueDate, entry.term)
        : addDays(row.issueDate, entry.term);
    if (at > due.get(row.id)!) due.set(row.id, at);
  }
  return due;
}

async function creditedBy(tx: Tx, ids: string[]): Promise<Map<string, Dec>> {
  const { documents } = schema;
  if (ids.length === 0) return new Map();
  const rows = await tx.db
    .select({
      invoiceId: documents.relatedDocumentId,
      credited: sql<string>`sum(${documents.total})`,
    })
    .from(documents)
    .where(
      and(
        eq(documents.documentType, '04'),
        eq(documents.status, 'AUTHORIZED'),
        sql`${documents.relatedDocumentId} = ${anyOf(ids)}`,
      ),
    )
    .groupBy(documents.relatedDocumentId);
  return new Map(rows.map((row) => [row.invoiceId!, new Dec(row.credited)]));
}

async function facts(tx: Tx, rows: Row[]): Promise<ReceivableInvoice[]> {
  // One after another: a transaction is one connection, which runs one query at a time.
  const due = await dueDates(tx, rows);
  const credited = await creditedBy(
    tx,
    rows.map((row) => row.id),
  );
  return rows.map((row) => ({
    id: row.id,
    number: documentNumber(row.series, row.sequential),
    issueDate: row.issueDate,
    dueDate: due.get(row.id)!,
    clientId: row.clientId,
    buyerName: row.buyerName,
    buyerIdentification: row.buyerIdentification,
    total: row.total,
    credited: (credited.get(row.id) ?? new Dec(0)).toFixed(2),
  }));
}

const visible = (ctx: ActorContext) =>
  ctx.issuePointIds === null
    ? undefined
    : inArray(schema.documents.issuePointId, [...ctx.issuePointIds]);

// Every authorized invoice, as a query for the aging report to sum and page in Postgres: loading
// them all into the web took seconds at 50,000 (ADR-024, ADR-053). The due date and credit notes
// are worked out as `dueDates` and `creditedBy` do for one invoice. The receivables module
// subtracts payments.
export function receivableInvoicesQuery(ctx: ActorContext, tx: Tx) {
  const { documents, documentPayments: terms } = schema;
  // The longest term of each unit: a later date can only come from the longest.
  const longest = tx.db
    .select({
      documentId: terms.documentId,
      revision: terms.revision,
      days: sql<number | null>`max(${terms.term}) FILTER (WHERE ${terms.termUnit} = 'dias')`.as(
        'days',
      ),
      months: sql<number | null>`max(${terms.term}) FILTER (WHERE ${terms.termUnit} = 'meses')`.as(
        'months',
      ),
    })
    .from(terms)
    .where(sql`${terms.term} IS NOT NULL`)
    .groupBy(terms.documentId, terms.revision)
    .as('terms');
  const credits = tx.db
    .select({
      invoiceId: documents.relatedDocumentId,
      credited: sql<string>`sum(${documents.total})`.as('credited'),
    })
    .from(documents)
    .where(and(eq(documents.documentType, '04'), eq(documents.status, 'AUTHORIZED')))
    .groupBy(documents.relatedDocumentId)
    .as('credits');
  return tx.db
    .select({
      id: documents.id,
      series: documents.series,
      sequential: documents.sequential,
      issueDate: documents.issueDate,
      buyerName: documents.buyerName,
      buyerIdentification: documents.buyerIdentification,
      total: documents.total,
      // Postgres holds a month's end as addMonths does: 31 Jan + 1 month is the last of February.
      dueDate: sql<string>`GREATEST(
        ${documents.issueDate},
        ${documents.issueDate} + ${longest.days},
        (${documents.issueDate} + make_interval(months => ${longest.months}))::date
      )::text`.as('due_date'),
      credited: sql<string>`coalesce(${credits.credited}, 0)`.as('credited'),
    })
    .from(documents)
    .leftJoin(
      longest,
      and(eq(longest.documentId, documents.id), eq(longest.revision, documents.revision)),
    )
    .leftJoin(credits, eq(credits.invoiceId, documents.id))
    .where(
      and(
        eq(documents.tenantId, ctx.tenantId),
        eq(documents.documentType, '01'),
        eq(documents.status, 'AUTHORIZED'),
        visible(ctx),
      ),
    );
}

// One invoice that can be collected, locked when a payment is about to change its balance so
// two payments at once can't both take the same part of it.
export async function receivableInvoice(
  ctx: ActorContext,
  tx: Tx,
  id: string,
  options: { lock?: boolean } = {},
): Promise<ReceivableInvoice> {
  const { documents } = schema;
  const query = tx.db
    .select(COLUMNS)
    .from(documents)
    .where(and(eq(documents.id, id), eq(documents.tenantId, ctx.tenantId), visible(ctx)));
  const [row] = options.lock ? await query.for('update') : await query;
  if (!row || row.documentType !== '01') throw new DomainError('NOT_FOUND', 'Invoice not found');
  if (row.status !== 'AUTHORIZED')
    throw new DomainError('NOT_RECEIVABLE', 'Only an authorized invoice is collected', {
      status: row.status,
    });
  return (await facts(tx, [row]))[0]!;
}
