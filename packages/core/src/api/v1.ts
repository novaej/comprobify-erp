import type { Database } from '@comprobify/db';
import { z } from 'zod';
import { pageProducts, PRODUCT_KINDS, getProduct, type Product } from '../catalog';
import {
  DOCUMENT_STATUSES,
  findByAccessKey,
  getDocument,
  listDocuments,
  type DocumentDetail,
} from '../documents';
import {
  DomainError,
  LIST_STATUSES,
  requireFeature,
  type ActorContext,
  type Clock,
} from '../kernel';
import { getClient, pageClients, type Client } from '../parties';
import { SRI_DOCUMENT_TYPES } from '../sri';
import { apiKeySummary, resolveApiKey } from '../tenancy';

// ADR-067: what /v1 takes and gives. Thin: each read calls the function the app's screen calls and
// only reshapes its answer into the public one, which changes by adding fields, never otherwise.
// Money and quantities are decimal strings, dates YYYY-MM-DD in Ecuador, instants UTC ISO 8601.

// A request's key, as an actor, or null for a key that isn't one (401). The plan must have the API.
export async function authenticateApiKey(
  db: Database,
  key: string,
  clock: Clock,
): Promise<ActorContext | null> {
  const ctx = await resolveApiKey(db, key, clock);
  if (ctx) requireFeature(ctx, 'API_ACCESS');
  return ctx;
}

const instant = z.iso.datetime();
const day = z.iso.date();
const decimal = z.string().regex(/^-?\d+(\.\d+)?$/);
const iso = (at: Date | null) => (at ? at.toISOString() : null);

export const pageOf = <T extends z.ZodType>(item: T) =>
  z.object({
    data: z.array(item),
    // Pass as `after` for the next page; null on the last.
    next: z.string().nullable(),
  });

const limit = z.coerce.number().int().min(1).max(100).default(25);
const after = z.string().trim().max(2_000).optional();

// --- The key ------------------------------------------------------------------------------------

export const meSchema = z.object({
  company: z.object({
    id: z.uuid(),
    ruc: z.string(),
    legalName: z.string(),
    tradeName: z.string().nullable(),
    // A live key acts on the real company; a test key on its test copy, which SRI's test
    // environment answers.
    live: z.boolean(),
  }),
  key: z.object({
    id: z.uuid(),
    name: z.string(),
    prefix: z.string(),
    scopes: z.array(z.string()),
    expiresAt: instant.nullable(),
  }),
  issuePoints: z.array(
    z.object({
      id: z.uuid(),
      code: z.string(),
      branchName: z.string(),
      // What the point issues: a type not listed is refused with DOCUMENT_TYPE_NOT_ENABLED.
      documentTypes: z.array(z.enum(SRI_DOCUMENT_TYPES)),
    }),
  ),
});
export type ApiMe = z.infer<typeof meSchema>;

export async function apiMe(ctx: ActorContext, db: Database): Promise<ApiMe> {
  const summary = await apiKeySummary(ctx, db);
  return {
    ...summary,
    key: { ...summary.key, expiresAt: iso(summary.key.expiresAt) },
    issuePoints: summary.issuePoints.map((point) => ({
      ...point,
      documentTypes: point.documentTypes as ApiMe['issuePoints'][number]['documentTypes'],
    })),
  };
}

// --- Documents ----------------------------------------------------------------------------------

export const documentsQuery = z.object({
  type: z.enum(SRI_DOCUMENT_TYPES).optional(),
  status: z.enum(DOCUMENT_STATUSES).optional(),
  issuePointId: z.uuid().optional(),
  // Issue dates, both included.
  from: day.optional(),
  to: day.optional(),
  // Number, buyer name or identification, or the external reference.
  q: z.string().trim().max(100).optional(),
  limit,
  after,
});

export const documentSummarySchema = z.object({
  id: z.uuid(),
  type: z.enum(SRI_DOCUMENT_TYPES),
  number: z.string(),
  issueDate: day,
  buyer: z.object({ name: z.string(), identification: z.string() }),
  total: decimal,
  status: z.enum(DOCUMENT_STATUSES),
});
export const documentPageSchema = pageOf(documentSummarySchema);
export type ApiDocumentPage = z.infer<typeof documentPageSchema>;

// Newest first, by issue date then number.
export async function apiDocuments(
  ctx: ActorContext,
  db: Database,
  raw: unknown,
): Promise<ApiDocumentPage> {
  const query = documentsQuery.parse(raw);
  const page = await listDocuments(ctx, db, {
    documentType: query.type,
    status: query.status,
    issuePointId: query.issuePointId,
    from: query.from,
    to: query.to,
    query: query.q,
    limit: query.limit,
    after: query.after,
  });
  return {
    data: page.rows.map((row) => ({
      id: row.id,
      type: row.documentType as z.infer<typeof documentSummarySchema>['type'],
      number: row.number,
      issueDate: row.issueDate,
      buyer: { name: row.buyerName, identification: row.buyerIdentification },
      total: row.total,
      status: row.status,
    })),
    next: page.next,
  };
}

const link = z.object({
  id: z.uuid(),
  type: z.enum(SRI_DOCUMENT_TYPES),
  number: z.string(),
  status: z.enum(DOCUMENT_STATUSES),
});

export const documentSchema = z.object({
  id: z.uuid(),
  type: z.enum(SRI_DOCUMENT_TYPES),
  number: z.string(),
  status: z.enum(DOCUMENT_STATUSES),
  // 49 digits; a re-issued document's earlier keys are in previousAccessKeys.
  accessKey: z.string(),
  // SRI's: 1 test, 2 production.
  environment: z.enum(['1', '2']),
  issueDate: day,
  issuePoint: z.string(),
  buyer: z.object({
    idType: z.string(),
    identification: z.string(),
    name: z.string(),
    address: z.string().nullable(),
    email: z.string().nullable(),
  }),
  subtotal: decimal,
  discount: decimal,
  taxes: z.array(
    z.object({ rateCode: z.string(), percent: decimal, base: decimal, value: decimal }),
  ),
  total: decimal,
  authorization: z.object({ number: z.string(), authorizedAt: instant }).nullable(),
  externalReference: z.string().nullable(),
  lines: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      quantity: decimal,
      unitPrice: decimal,
      discount: decimal,
      ivaRateCode: z.string(),
      subtotal: decimal,
    }),
  ),
  payments: z.array(
    z.object({
      method: z.string(),
      amount: decimal,
      term: z.number().int().nullable(),
      termUnit: z.string().nullable(),
    }),
  ),
  previousAccessKeys: z.array(z.object({ accessKey: z.string(), issueDate: day })),
  // The invoice a credit note or guía is for, and what was made from this one.
  origin: link.nullable(),
  derived: z.array(link),
  // A guía's move, read from its signed XML; null for every other type.
  transport: z
    .object({
      departureAddress: z.string(),
      carrier: z.object({
        idType: z.string(),
        identification: z.string(),
        name: z.string(),
        rise: z.string().nullable(),
      }),
      start: day,
      end: day,
      plate: z.string(),
      recipients: z.array(
        z.object({
          identification: z.string(),
          name: z.string(),
          address: z.string(),
          reason: z.string(),
          customsDocument: z.string().nullable(),
          destinationEstablishment: z.string().nullable(),
          route: z.string().nullable(),
          support: z
            .object({ number: z.string(), authorization: z.string().nullable(), issueDate: day })
            .nullable(),
          lines: z.array(
            z.object({
              code: z.string().nullable(),
              auxiliaryCode: z.string().nullable(),
              name: z.string(),
              quantity: decimal,
              additionalDetails: z.array(z.object({ name: z.string(), value: z.string() })),
            }),
          ),
        }),
      ),
    })
    .nullable(),
});
export type ApiDocument = z.infer<typeof documentSchema>;

type DocType = ApiDocument['type'];
const linkOf = (other: DocumentDetail['derived'][number]) => ({
  id: other.id,
  type: other.documentType as DocType,
  number: other.number,
  status: other.status,
});

// A document's id from its id or an access key it has or had (FR-DOC-6). Anything else, or a
// document the key may not see (another company, an issue point it lacks), is NOT_FOUND.
export async function documentIdOf(ctx: ActorContext, db: Database, ref: string): Promise<string> {
  if (/^\d{49}$/.test(ref)) {
    const found = await findByAccessKey(ctx, db, ref);
    if (!found) throw new DomainError('NOT_FOUND', 'Document not found');
    return (await getDocument(ctx, db, found.documentId)).id;
  }
  if (!z.uuid().safeParse(ref).success) throw new DomainError('NOT_FOUND', 'Document not found');
  return (await getDocument(ctx, db, ref)).id;
}

// By id, or by access key.
export async function apiDocument(
  ctx: ActorContext,
  db: Database,
  idOrAccessKey: string,
): Promise<ApiDocument> {
  let id = idOrAccessKey;
  if (/^\d{49}$/.test(idOrAccessKey)) {
    const found = await findByAccessKey(ctx, db, idOrAccessKey);
    if (!found) throw new DomainError('NOT_FOUND', 'Document not found');
    id = found.documentId;
  } else if (!z.uuid().safeParse(idOrAccessKey).success) {
    throw new DomainError('NOT_FOUND', 'Document not found');
  }
  const doc = await getDocument(ctx, db, id);
  return {
    id: doc.id,
    type: doc.documentType as DocType,
    number: doc.number,
    status: doc.status,
    accessKey: doc.accessKey,
    environment: doc.ambiente as ApiDocument['environment'],
    issueDate: doc.issueDate,
    issuePoint: doc.issuePoint,
    buyer: doc.buyer,
    subtotal: doc.subtotal,
    discount: doc.discount,
    taxes: doc.taxTotals,
    total: doc.total,
    authorization:
      doc.authorizationNumber && doc.authorizedAt
        ? { number: doc.authorizationNumber, authorizedAt: doc.authorizedAt.toISOString() }
        : null,
    externalReference: doc.externalReference,
    lines: doc.lines.map(({ base, ...line }) => ({ ...line, subtotal: base })),
    payments: doc.payments,
    previousAccessKeys: doc.previousKeys.map(({ accessKey, issueDate }) => ({
      accessKey,
      issueDate,
    })),
    origin: doc.origin ? linkOf(doc.origin) : null,
    derived: doc.derived.map(linkOf),
    transport: doc.transport,
  };
}

// --- Clients ------------------------------------------------------------------------------------

export const clientsQuery = z.object({
  // Exact, to find the client an ERP already knows.
  identification: z.string().trim().max(20).optional(),
  q: z.string().trim().max(100).optional(),
  status: z.enum(LIST_STATUSES).default('all'),
  limit,
  after,
});

export const clientSchema = z.object({
  id: z.uuid(),
  idType: z.string(),
  identification: z.string(),
  name: z.string(),
  emails: z.array(z.string()),
  phone: z.string().nullable(),
  address: z.string().nullable(),
  paymentTerm: z.number().int().nullable(),
  paymentTermUnit: z.string().nullable(),
  active: z.boolean(),
  createdAt: instant,
  updatedAt: instant,
});
export type ApiClient = z.infer<typeof clientSchema>;
export const clientPageSchema = pageOf(clientSchema);

const clientOf = (row: Client): ApiClient => ({
  id: row.id,
  idType: row.idType,
  identification: row.identification,
  name: row.name,
  emails: row.emails,
  phone: row.phone,
  address: row.address,
  paymentTerm: row.paymentTerm,
  paymentTermUnit: row.paymentTermUnit,
  active: row.active,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

// Oldest first, so a sync pages through every client once.
export async function apiClients(
  ctx: ActorContext,
  db: Database,
  raw: unknown,
): Promise<z.infer<typeof clientPageSchema>> {
  const query = clientsQuery.parse(raw);
  const page = await pageClients(ctx, db, {
    identification: query.identification,
    query: query.q,
    status: query.status,
    limit: query.limit,
    after: query.after,
  });
  return { data: page.rows.map(clientOf), next: page.next };
}

export async function apiClient(ctx: ActorContext, db: Database, id: string): Promise<ApiClient> {
  if (!z.uuid().safeParse(id).success) throw new DomainError('NOT_FOUND', 'Client not found');
  return clientOf(await getClient(ctx, db, id));
}

// --- Products -----------------------------------------------------------------------------------

export const productsQuery = z.object({
  // Exact, to find the product an ERP already knows.
  code: z.string().trim().max(25).optional(),
  kind: z.enum(PRODUCT_KINDS).optional(),
  q: z.string().trim().max(100).optional(),
  status: z.enum(LIST_STATUSES).default('all'),
  limit,
  after,
});

export const productSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  auxiliaryCode: z.string().nullable(),
  name: z.string(),
  description: z.string().nullable(),
  kind: z.enum(PRODUCT_KINDS),
  unit: z.string().nullable(),
  price: decimal,
  cost: decimal.nullable(),
  ivaRateCode: z.string(),
  tracksStock: z.boolean(),
  additionalDetails: z.array(z.object({ name: z.string(), value: z.string() })),
  active: z.boolean(),
  createdAt: instant,
  updatedAt: instant,
});
export type ApiProduct = z.infer<typeof productSchema>;
export const productPageSchema = pageOf(productSchema);

const productOf = (row: Product): ApiProduct => ({
  id: row.id,
  code: row.code,
  auxiliaryCode: row.auxiliaryCode,
  name: row.name,
  description: row.description,
  kind: row.kind,
  unit: row.unit,
  price: row.price,
  cost: row.cost,
  ivaRateCode: row.ivaRateCode,
  tracksStock: row.tracksStock,
  additionalDetails: row.additionalDetails,
  active: row.active,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export async function apiProducts(
  ctx: ActorContext,
  db: Database,
  raw: unknown,
): Promise<z.infer<typeof productPageSchema>> {
  const query = productsQuery.parse(raw);
  const page = await pageProducts(ctx, db, {
    code: query.code,
    kind: query.kind,
    query: query.q,
    status: query.status,
    limit: query.limit,
    after: query.after,
  });
  return { data: page.rows.map(productOf), next: page.next };
}

export async function apiProduct(ctx: ActorContext, db: Database, id: string): Promise<ApiProduct> {
  if (!z.uuid().safeParse(id).success) throw new DomainError('NOT_FOUND', 'Product not found');
  return productOf(await getProduct(ctx, db, id));
}
