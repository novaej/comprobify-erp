import type { Database } from '@comprobify/db';
import { z } from 'zod';
import {
  createCreditNote,
  createGuide,
  createInvoice,
  creditNoteInput,
  guideInput,
  documentRide,
  documentXml,
  invoiceInput,
  resendDocumentEmail,
  voidDocument,
  type IssueDeps,
} from '../documents';
import { Dec, DomainError, type ActorContext } from '../kernel';
import { clientInput, createClient, pageClients } from '../parties';
import { documentTotals, type SriClient } from '../sri';
import type { WebhookJobs } from '../webhooks';
import { usableIssuePoints } from '../tenancy';
import { apiClient, apiDocument, documentIdOf, type ApiDocument } from './v1';

// ADR-067: issuing through the API. What the app's forms send by id (the client, the issue point)
// a system sends as it knows it: the buyer's data, the point's code. These turn one into the
// other and call the same functions the forms call, so every rule stays theirs.

// The point by id or by code (`001-001`); with neither, the key's only one.
const issuePointFields = {
  issuePointId: z.uuid().optional(),
  issuePoint: z
    .string()
    .regex(/^\d{3}-\d{3}$/)
    .optional(),
};

async function issuePointOf(
  ctx: ActorContext,
  db: Database,
  given: { issuePointId?: string | undefined; issuePoint?: string | undefined },
): Promise<string> {
  // A key's points, or a person's through an assistant (ADR-074).
  const issuePoints = await usableIssuePoints(ctx, db);
  const found = given.issuePointId
    ? issuePoints.find((point) => point.id === given.issuePointId)
    : given.issuePoint
      ? issuePoints.find((point) => point.code === given.issuePoint)
      : issuePoints.length === 1
        ? issuePoints[0]
        : undefined;
  if (found) return found.id;
  if (!given.issuePointId && !given.issuePoint)
    throw new DomainError('ISSUE_POINT_REQUIRED', 'Say which issue point: several may be used');
  throw new DomainError('ISSUE_POINT_NOT_FOUND', 'No active issue point by that id or code');
}

// The buyer as the client's own fields, checked as the client form checks them; matched to a
// client by identification.
const buyerInput = clientInput;

export const apiInvoiceInput = z
  .object({
    ...issuePointFields,
    // An existing client, or the buyer's data; with neither, consumidor final.
    clientId: z.uuid().optional(),
    buyer: buyerInput.optional(),
    lines: invoiceInput.shape.lines,
    payments: invoiceInput.shape.payments,
    additionalInfo: invoiceInput.shape.additionalInfo,
    externalReference: invoiceInput.shape.externalReference,
  })
  .refine((input) => !(input.clientId && input.buyer), {
    path: ['buyer'],
    message: 'Send clientId or buyer, not both',
  });
export type ApiInvoiceInput = z.input<typeof apiInvoiceInput>;

// The buyer's client: found by identification and kept current with what the invoice says, as
// the app's form does (FR-MD-2), or made. Changing or making one needs clients.manage.
async function buyerClient(
  ctx: ActorContext,
  db: Database,
  buyer: z.output<typeof buyerInput>,
): Promise<{ clientId: string; changes: z.input<typeof invoiceInput>['clientChanges'] }> {
  const [existing] = (
    await pageClients(ctx, db, { identification: buyer.identification, limit: 1 })
  ).rows;
  const manages = ctx.permissions.includes('clients.manage');
  const changes = manages
    ? { name: buyer.name, emails: buyer.emails, phone: buyer.phone, address: buyer.address }
    : null;
  if (existing) return { clientId: existing.id, changes };
  const made = await createClient(ctx, db, buyer);
  return { clientId: made.id, changes };
}

// What an invoice would be, without issuing it: for an assistant's preview (ADR-074). The
// issue point and buyer as they'd be found, the lines and totals as the document would compute
// them. The rules that need the document itself (FR-DOC-9) run when it is issued.
export async function apiInvoicePreview(
  ctx: ActorContext,
  db: Database,
  raw: unknown,
): Promise<{ input: z.output<typeof apiInvoiceInput>; preview: Record<string, unknown> }> {
  const input = apiInvoiceInput.parse(raw);
  const issuePointId = await issuePointOf(ctx, db, input);
  const point = (await usableIssuePoints(ctx, db)).find((item) => item.id === issuePointId);
  const buyer = input.clientId
    ? await apiClient(ctx, db, input.clientId).then((client) => ({
        name: client.name,
        identification: client.identification,
        known: true,
      }))
    : input.buyer
      ? {
          name: input.buyer.name,
          identification: input.buyer.identification,
          known:
            (await pageClients(ctx, db, { identification: input.buyer.identification, limit: 1 }))
              .rows.length > 0,
        }
      : { name: 'CONSUMIDOR FINAL', identification: '9999999999999', known: true };
  const totals = documentTotals(input.lines);
  const paid = input.payments.reduce((sum, payment) => sum.add(payment.amount), new Dec(0));
  return {
    input: { ...input, issuePointId, issuePoint: undefined },
    preview: {
      document: 'factura',
      issuePoint: point?.code ?? null,
      buyer,
      lines: input.lines.map((line) => ({
        code: line.code,
        name: line.name,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        discount: line.discount,
        ivaRateCode: line.ivaRateCode,
      })),
      subtotal: totals.subtotal.toFixed(2),
      discount: totals.discount.toFixed(2),
      taxes: totals.taxes.map((tax) => ({
        rateCode: tax.rateCode,
        percent: tax.percent.toString(),
        base: tax.base.toFixed(2),
        value: tax.value.toFixed(2),
      })),
      total: totals.total.toFixed(2),
      payments: input.payments,
      paymentsMatchTotal: paid.eq(totals.total),
      environment: ctx.tenantMode === 'TEST' ? 'test' : 'production',
    },
  };
}

export type ApiIssued = { document: ApiDocument; created: boolean };

// 202: numbered, signed and queued for SRI in one transaction. The same Idempotency-Key with the
// same body returns the same document; with another body, IDEMPOTENCY_CONFLICT.
export async function apiCreateInvoice(
  ctx: ActorContext,
  db: Database,
  raw: unknown,
  idempotencyKey: string | null,
  deps: IssueDeps,
): Promise<ApiIssued> {
  const input = apiInvoiceInput.parse(raw);
  const issuePointId = await issuePointOf(ctx, db, input);
  const buyer = input.buyer
    ? await buyerClient(ctx, db, input.buyer)
    : { clientId: input.clientId ?? null, changes: null };
  const issued = await createInvoice(
    ctx,
    db,
    {
      issuePointId,
      clientId: buyer.clientId,
      clientChanges: buyer.changes,
      lines: input.lines,
      payments: input.payments,
      additionalInfo: input.additionalInfo,
      externalReference: input.externalReference,
      idempotencyKey,
    },
    deps,
  );
  return { document: await apiDocument(ctx, db, issued.id), created: issued.created };
}

export const apiCreditNoteInput = z.object({
  ...issuePointFields,
  // The invoice it credits, by id or access key.
  invoice: z.string().trim().min(1).max(49),
  reason: creditNoteInput.shape.reason,
  lines: creditNoteInput.shape.lines,
  additionalInfo: creditNoteInput.shape.additionalInfo,
  returnStock: creditNoteInput.shape.returnStock,
  externalReference: creditNoteInput.shape.externalReference,
});
export type ApiCreditNoteInput = z.input<typeof apiCreditNoteInput>;

export async function apiCreateCreditNote(
  ctx: ActorContext,
  db: Database,
  raw: unknown,
  idempotencyKey: string | null,
  deps: IssueDeps,
): Promise<ApiIssued> {
  const input = apiCreditNoteInput.parse(raw);
  const issuePointId = await issuePointOf(ctx, db, input);
  const issued = await createCreditNote(
    ctx,
    db,
    {
      issuePointId,
      originId: await documentIdOf(ctx, db, input.invoice),
      reason: input.reason,
      lines: input.lines,
      additionalInfo: input.additionalInfo,
      returnStock: input.returnStock,
      externalReference: input.externalReference,
      idempotencyKey,
    },
    deps,
  );
  return { document: await apiDocument(ctx, db, issued.id), created: issued.created };
}

export const apiGuideInput = z.object({
  ...issuePointFields,
  // The invoice it moves goods for, by id or access key, when there is one.
  invoice: z.string().trim().min(1).max(49).optional(),
  departureAddress: guideInput.shape.departureAddress,
  carrier: guideInput.shape.carrier,
  transportStart: guideInput.shape.transportStart,
  transportEnd: guideInput.shape.transportEnd,
  plate: guideInput.shape.plate,
  recipients: guideInput.shape.recipients,
  additionalInfo: guideInput.shape.additionalInfo,
  externalReference: guideInput.shape.externalReference,
});
export type ApiGuideInput = z.input<typeof apiGuideInput>;

// A guía de remisión (FR-DOC-12): no totals, one line per item moved.
export async function apiCreateGuide(
  ctx: ActorContext,
  db: Database,
  raw: unknown,
  idempotencyKey: string | null,
  deps: IssueDeps,
): Promise<ApiIssued> {
  const input = apiGuideInput.parse(raw);
  const issuePointId = await issuePointOf(ctx, db, input);
  const issued = await createGuide(
    ctx,
    db,
    {
      issuePointId,
      originId: input.invoice ? await documentIdOf(ctx, db, input.invoice) : null,
      departureAddress: input.departureAddress,
      carrier: input.carrier,
      transportStart: input.transportStart,
      transportEnd: input.transportEnd,
      plate: input.plate,
      recipients: input.recipients,
      additionalInfo: input.additionalInfo,
      externalReference: input.externalReference,
      idempotencyKey,
    },
    deps,
  );
  return { document: await apiDocument(ctx, db, issued.id), created: issued.created };
}

export const apiVoidInput = z.object({
  // When SRI's validity service is down: the company states it voided the document on SRI's
  // portal, as the app's dialog lets a person do.
  attestedVoidedAtSri: z.boolean().default(false),
});

// SRI's portal voids the document first; this checks it with SRI and records it (FR-DOC-8).
export async function apiVoidDocument(
  ctx: ActorContext,
  db: Database,
  ref: string,
  raw: unknown,
  deps: { sri: Pick<SriClient, 'validity'>; jobs: WebhookJobs },
): Promise<ApiDocument> {
  const input = apiVoidInput.parse(raw ?? {});
  const id = await documentIdOf(ctx, db, ref);
  await voidDocument(ctx, db, id, input, deps);
  return apiDocument(ctx, db, id);
}

// The buyer's email again, queued; the email log says what became of it.
export async function apiResendDocument(
  ctx: ActorContext,
  db: Database,
  ref: string,
  deps: Parameters<typeof resendDocumentEmail>[3],
): Promise<{ queued: true }> {
  await resendDocumentEmail(ctx, db, await documentIdOf(ctx, db, ref), deps);
  return { queued: true };
}

// The RIDE (PDF) once authorized, and the XML: SRI's authorization once there is one, the
// signed document before. Found as the document is, so a key's issue points hold for them too.
export async function apiDocumentFile(
  ctx: ActorContext,
  db: Database,
  ref: string,
  kind: 'ride' | 'xml',
): Promise<{ filename: string; content: Buffer | string; type: string }> {
  const id = await documentIdOf(ctx, db, ref);
  if (kind === 'ride') return { ...(await documentRide(ctx, db, id)), type: 'application/pdf' };
  return { ...(await documentXml(ctx, db, id)), type: 'application/xml' };
}
