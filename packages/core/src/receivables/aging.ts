import { and, eq, isNull, schema, sql, type Database, type SQL, type Tx } from '@comprobify/db';
import { z } from 'zod';
import { documentNumber, receivableInvoicesQuery } from '../documents';
import {
  Dec,
  ecuadorDate,
  keysetPage,
  toSriAmount,
  type ActorContext,
  type KeysetPage,
  type KeysetRequest,
} from '../kernel';
import { canRead } from './payments';

// FR-SAL-10 (ADR-024): what clients owe, by how late it is. Worked out in Postgres, so a page
// reads the 50 rows it shows and five sums, however many invoices are open (ADR-053).

export const AGING_BUCKETS = ['CURRENT', 'D1_30', 'D31_60', 'D61_90', 'D90_PLUS'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

// The most days past due each bucket holds; 0 or less is not yet due. The last holds the rest.
const BUCKET_LIMITS: [AgingBucket, number][] = [
  ['CURRENT', 0],
  ['D1_30', 30],
  ['D31_60', 60],
  ['D61_90', 90],
];

export function bucketOf(daysOverdue: number): AgingBucket {
  return BUCKET_LIMITS.find(([, limit]) => daysOverdue <= limit)?.[0] ?? 'D90_PLUS';
}

// bucketOf in SQL, from the same limits.
const bucketSql = (days: SQL) =>
  sql<AgingBucket>`CASE ${sql.join(
    BUCKET_LIMITS.map(([bucket, limit]) => sql`WHEN ${days} <= ${limit} THEN ${bucket}::text`),
    sql` `,
  )} ELSE 'D90_PLUS' END`;

export const agingFilters = z.object({
  bucket: z.enum(AGING_BUCKETS).optional(),
  // A client's identification, as the invoice states it.
  buyer: z.string().trim().max(20).optional(),
});
export type AgingFilters = z.input<typeof agingFilters>;

export type AgingRow = {
  id: string;
  number: string;
  buyerName: string;
  buyerIdentification: string;
  issueDate: string;
  dueDate: string;
  daysOverdue: number;
  bucket: AgingBucket;
  total: string;
  paid: string;
  balance: string;
};

export type AgingSummary = {
  asOf: string;
  // What is owed in each bucket, whatever the filter, so the filter's choices keep their sums.
  buckets: { bucket: AgingBucket; count: number; balance: string }[];
  total: string;
};

// Oldest due first; the filter applies to the rows.
export type AgingReport = AgingSummary & { rows: AgingRow[] };
export type AgingScreen = AgingSummary & { page: KeysetPage<AgingRow> };

export const AGING_PAGE_SIZE = 50;

// The open invoices, each with its balance and bucket as of a day, as one query to sum or page.
function openInvoices(ctx: ActorContext, tx: Tx, asOf: string) {
  const { invoicePayments: payments } = schema;
  const invoices = tx.db.$with('invoices').as(receivableInvoicesQuery(ctx, tx));
  const paid = tx.db.$with('paid').as(
    tx.db
      .select({
        documentId: payments.documentId,
        paid: sql<string>`sum(${payments.amount})`.as('paid'),
      })
      .from(payments)
      .where(isNull(payments.voidedAt))
      .groupBy(payments.documentId),
  );
  const paidSoFar = sql`coalesce(${paid.paid}, 0)`;
  const balance = sql`${invoices.total} - ${invoices.credited} - ${paidSoFar}`;
  const late = sql`(${asOf}::date - ${invoices.dueDate}::date)`;
  const open = tx.db.$with('open').as(
    tx.db
      .select({
        id: invoices.id,
        series: invoices.series,
        sequential: invoices.sequential,
        buyerName: invoices.buyerName,
        buyerIdentification: invoices.buyerIdentification,
        issueDate: invoices.issueDate,
        dueDate: invoices.dueDate,
        total: invoices.total,
        paid: sql<string>`${paidSoFar}`.as('paid_so_far'),
        balance: sql<string>`${balance}`.as('balance'),
        late: sql<number>`${late}`.as('late'),
        bucket: bucketSql(late).as('bucket'),
      })
      .from(invoices)
      .leftJoin(paid, eq(paid.documentId, invoices.id))
      .where(sql`${balance} > 0`),
  );
  return { query: tx.db.with(invoices, paid, open), open };
}

type OpenRow = {
  id: string;
  series: string;
  sequential: number;
  buyerName: string;
  buyerIdentification: string;
  issueDate: string;
  dueDate: string;
  total: string;
  paid: string;
  balance: string;
  late: number;
  bucket: AgingBucket;
};

const rowOf = (row: OpenRow): AgingRow => ({
  id: row.id,
  number: documentNumber(row.series, row.sequential),
  buyerName: row.buyerName,
  buyerIdentification: row.buyerIdentification,
  issueDate: row.issueDate,
  dueDate: row.dueDate,
  daysOverdue: Math.max(Number(row.late), 0),
  bucket: row.bucket,
  total: row.total,
  paid: toSriAmount(new Dec(row.paid)),
  balance: toSriAmount(new Dec(row.balance)),
});

type BucketSum = { bucket: AgingBucket; count: number; balance: string | null };

const headOf = (sums: BucketSum[], asOf: string): AgingSummary => {
  const of = new Map(sums.map((row) => [row.bucket, row]));
  const buckets = AGING_BUCKETS.map((bucket) => ({
    bucket,
    count: of.get(bucket)?.count ?? 0,
    balance: toSriAmount(new Dec(of.get(bucket)?.balance ?? 0)),
  }));
  return {
    asOf,
    buckets,
    total: toSriAmount(buckets.reduce((sum, bucket) => sum.add(bucket.balance), new Dec(0))),
  };
};

async function summary(
  { query, open }: ReturnType<typeof openInvoices>,
  asOf: string,
): Promise<AgingSummary> {
  const sums = await query
    .select({
      bucket: open.bucket,
      count: sql<number>`count(*)::int`,
      balance: sql<string>`sum(${open.balance})::text`,
    })
    .from(open)
    .groupBy(open.bucket);
  return headOf(sums, asOf);
}

function filtered(
  { open }: ReturnType<typeof openInvoices>,
  filters: z.output<typeof agingFilters>,
) {
  return and(
    filters.bucket ? eq(open.bucket, filters.bucket) : undefined,
    filters.buyer ? eq(open.buyerIdentification, filters.buyer) : undefined,
  );
}

// Every open invoice, as of today in Ecuador: the report and its CSV.
export async function agingReport(
  ctx: ActorContext,
  db: Database,
  raw: AgingFilters = {},
): Promise<AgingReport> {
  canRead(ctx);
  const filters = agingFilters.parse(raw);
  const asOf = ecuadorDate(ctx.clock.now());
  return db.withTenant({ tenantId: ctx.tenantId }, async (tx) => {
    const open = openInvoices(ctx, tx, asOf);
    // One after another: a transaction is one connection, which runs one query at a time.
    const head = await summary(open, asOf);
    const rows = await open.query
      .select()
      .from(open.open)
      .where(filtered(open, filters))
      .orderBy(open.open.dueDate, open.open.series, open.open.sequential, open.open.id);
    return { ...head, rows: rows.map(rowOf) };
  });
}

// The screen: the sums, and one page of the rows, oldest due first.
export async function agingScreen(
  ctx: ActorContext,
  db: Database,
  raw: AgingFilters = {},
  request: KeysetRequest = {},
  size = AGING_PAGE_SIZE,
): Promise<AgingScreen> {
  canRead(ctx);
  const filters = agingFilters.parse(raw);
  const asOf = ecuadorDate(ctx.clock.now());
  return db.withTenant({ tenantId: ctx.tenantId }, async (tx) => {
    const open = openInvoices(ctx, tx, asOf);
    // Two passes over the open invoices: folding the sums into the page made Postgres
    // materialize every row, which cost what the second pass saves.
    const head = await summary(open, asOf);
    const { open: rows } = open;
    const page = await keysetPage(
      [
        { expr: sql`${rows.dueDate}`, direction: 'asc' },
        { expr: sql`${rows.series}`, direction: 'asc' },
        { expr: sql`${rows.sequential}`, direction: 'asc' },
        { expr: sql`${rows.id}`, direction: 'asc' },
      ],
      request,
      size,
      (seek, order, limit) =>
        open.query
          .select()
          .from(rows)
          .where(and(filtered(open, filters), seek))
          .orderBy(...order)
          .limit(limit),
      (row) => [row.dueDate, row.series, row.sequential, row.id],
    );
    return { ...head, page: { ...page, rows: page.rows.map(rowOf) } };
  });
}
