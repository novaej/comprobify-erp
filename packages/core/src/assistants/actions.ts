import { and, eq, gt, isNull, schema, type AssistantAction, type Database } from '@comprobify/db';
import { z } from 'zod';
import {
  apiCreateInvoice,
  apiDocument,
  apiInvoicePreview,
  apiVoidDocument,
  apiVoidInput,
} from '../api';
import type { IssueDeps } from '../documents';
import { adjustmentInput, adjustStock, productStock } from '../inventory';
import { Dec, DomainError, type ActorContext } from '../kernel';
import { getReceivable, paymentInput, recordPayment } from '../receivables';
import type { SriClient } from '../sri';
import type { WebhookJobs } from '../webhooks';

// ADR-070, ADR-074: an assistant never writes in one step. A write tool checks and computes,
// stores the action with its validated input, and returns a preview with a confirmationId.
// Only confirm, with that id, as the same user through the same assistant, within ten minutes,
// once, runs it: the stored input, so nothing but what was previewed.

export const CONFIRMATION_MINUTES = 10;
const CONSUMER_FINAL_ID = '9999999999999';

// What is stored: the validated input as JSON, defaults applied.
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as Record<string, unknown>;

export type ActionDeps = {
  issue: IssueDeps;
  void: { sri: Pick<SriClient, 'validity'>; jobs: WebhookJobs };
};

// Who is asking: the actor, and the assistant (an OAuth client id) it acts through.
export type Asker = { ctx: ActorContext; clientId: string };

export type Preview = {
  confirmationId: string;
  expiresAt: string;
  action: AssistantAction;
  preview: Record<string, unknown>;
  // What the assistant should do next, said once so every tool says it alike.
  next: string;
};

async function store(
  db: Database,
  asker: Asker,
  action: AssistantAction,
  input: Record<string, unknown>,
  preview: Record<string, unknown>,
): Promise<Preview> {
  const { ctx } = asker;
  const expiresAt = new Date(ctx.clock.now().getTime() + CONFIRMATION_MINUTES * 60_000);
  const [row] = await db.withTenant({ tenantId: ctx.tenantId }, ({ db: tx }) =>
    tx
      .insert(schema.assistantConfirmations)
      .values({
        tenantId: ctx.tenantId,
        userId: ctx.userId!,
        clientId: asker.clientId,
        action,
        input,
        expiresAt,
      })
      .returning({ id: schema.assistantConfirmations.id }),
  );
  return {
    confirmationId: row!.id,
    expiresAt: expiresAt.toISOString(),
    action,
    preview: {
      ...preview,
      ...(ctx.tenantMode === 'TEST' ? { testEnvironment: true } : {}),
    },
    next: `Show the user this preview and ask them to confirm. Only if they do, call confirm_action with this confirmationId within ${CONFIRMATION_MINUTES} minutes.`,
  };
}

// --- The previews --------------------------------------------------------------------------------

export async function previewInvoice(db: Database, asker: Asker, raw: unknown): Promise<Preview> {
  const { input, preview } = await apiInvoicePreview(asker.ctx, db, raw);
  return store(db, asker, 'invoice.issue', plain(input), preview);
}

export const voidPreviewInput = apiVoidInput.extend({
  // The document's id or its 49-digit access key.
  id: z.string().trim().min(1).max(64),
});

export async function previewVoid(db: Database, asker: Asker, raw: unknown): Promise<Preview> {
  const input = voidPreviewInput.parse(raw);
  const document = await apiDocument(asker.ctx, db, input.id);
  if (document.status !== 'AUTHORIZED')
    throw new DomainError('DOCUMENT_NOT_VOIDABLE', 'Only an authorized document can be voided', {
      status: document.status,
    });
  // As the void itself refuses it (FR-DOC-8): said now, not after the user said yes.
  if (document.buyer.identification === CONSUMER_FINAL_ID)
    throw new DomainError('VOID_CONSUMER_FINAL', 'A consumidor final invoice can not be voided');
  return store(
    db,
    asker,
    'document.void',
    { id: document.id, attestedVoidedAtSri: input.attestedVoidedAtSri },
    {
      document: {
        type: document.type,
        number: document.number,
        issueDate: document.issueDate,
        buyer: document.buyer,
        total: document.total,
      },
      note: 'SRI voids it first: the document must already be voided on the SRI portal. Comprobify checks with SRI before recording it.',
    },
  );
}

export async function previewPayment(db: Database, asker: Asker, raw: unknown): Promise<Preview> {
  const input = paymentInput.parse(raw);
  const receivable = await getReceivable(asker.ctx, db, input.documentId);
  const after = new Dec(receivable.balance).sub(input.amount);
  return store(db, asker, 'payment.record', plain(input), {
    invoice: receivable.invoice,
    amount: input.amount,
    method: input.method,
    paidOn: input.paidOn ?? 'today',
    reference: input.reference,
    balanceBefore: receivable.balance,
    balanceAfter: after.toFixed(2),
    ...(after.isNegative() ? { warning: 'The amount is more than the balance due' } : {}),
  });
}

export async function previewStockAdjustment(
  db: Database,
  asker: Asker,
  raw: unknown,
): Promise<Preview> {
  const input = adjustmentInput.parse(raw);
  const stock = await productStock(asker.ctx, db, input.productId);
  const warehouse = stock.warehouses.find((item) => item.id === input.warehouseId);
  if (!warehouse) throw new DomainError('WAREHOUSE_NOT_FOUND', 'No such warehouse');
  const change = input.direction === 'IN' ? new Dec(input.quantity) : new Dec(input.quantity).neg();
  return store(db, asker, 'stock.adjust', plain(input), {
    product: { code: stock.product.code, name: stock.product.name },
    warehouse: warehouse.name,
    direction: input.direction,
    quantity: input.quantity,
    reason: input.reason,
    onHandBefore: warehouse.onHand,
    onHandAfter: new Dec(warehouse.onHand).add(change).toString(),
  });
}

// --- The confirmation ----------------------------------------------------------------------------

export const confirmInput = z.object({ confirmationId: z.uuid() });

// Claimed in one statement, so two confirmations of one preview never both run. Then run as the
// actor through the assistant; what came of it is kept with the confirmation.
export async function confirmAction(
  db: Database,
  asker: Asker,
  raw: unknown,
  deps: ActionDeps,
): Promise<Record<string, unknown>> {
  const { confirmationId } = confirmInput.parse(raw);
  const { ctx } = asker;
  const { assistantConfirmations: table } = schema;
  const now = ctx.clock.now();
  const claimed = await db.withTenant({ tenantId: ctx.tenantId }, async ({ db: tx }) => {
    const [row] = await tx
      .update(table)
      .set({ confirmedAt: now })
      .where(
        and(
          eq(table.id, confirmationId),
          eq(table.userId, ctx.userId!),
          eq(table.clientId, asker.clientId),
          isNull(table.confirmedAt),
          gt(table.expiresAt, now),
        ),
      )
      .returning({ action: table.action, input: table.input });
    if (row) return row;
    const [found] = await tx
      .select({ confirmedAt: table.confirmedAt, expiresAt: table.expiresAt })
      .from(table)
      .where(
        and(
          eq(table.id, confirmationId),
          eq(table.userId, ctx.userId!),
          eq(table.clientId, asker.clientId),
        ),
      );
    if (!found) throw new DomainError('CONFIRMATION_NOT_FOUND', 'No such preview to confirm');
    if (found.confirmedAt)
      throw new DomainError('CONFIRMATION_USED', 'This preview was already confirmed');
    throw new DomainError('CONFIRMATION_EXPIRED', 'This preview expired: make it again');
  });

  const finish = (outcome: string, result: Record<string, unknown> | null) =>
    db.withTenant({ tenantId: ctx.tenantId }, ({ db: tx }) =>
      tx.update(table).set({ outcome, result }).where(eq(table.id, confirmationId)),
    );
  try {
    const result = await run(db, ctx, claimed.action, claimed.input, confirmationId, deps);
    await finish('DONE', result);
    return result;
  } catch (error) {
    await finish(error instanceof DomainError ? error.code : 'ERROR', null);
    throw error;
  }
}

async function run(
  db: Database,
  ctx: ActorContext,
  action: AssistantAction,
  input: Record<string, unknown>,
  confirmationId: string,
  deps: ActionDeps,
): Promise<Record<string, unknown>> {
  switch (action) {
    case 'invoice.issue': {
      // The confirmation is the idempotency key: a retried confirmation finds the same invoice.
      const issued = await apiCreateInvoice(
        ctx,
        db,
        input,
        `assistant:${confirmationId}`,
        deps.issue,
      );
      return { document: issued.document };
    }
    case 'document.void': {
      const { id, ...rest } = input as { id: string };
      return { document: await apiVoidDocument(ctx, db, id, rest, deps.void) };
    }
    case 'payment.record': {
      const payment = await recordPayment(ctx, db, input as z.input<typeof paymentInput>);
      const receivable = await getReceivable(ctx, db, payment.documentId);
      return {
        payment: { id: payment.id, amount: payment.amount, paidOn: payment.paidOn },
        balance: receivable.balance,
        status: receivable.status,
      };
    }
    case 'stock.adjust': {
      const applied = await adjustStock(ctx, db, input as z.input<typeof adjustmentInput>);
      return { onHand: applied.level.onHand, reserved: applied.level.reserved };
    }
    default:
      throw new DomainError('UNKNOWN_ACTION', 'No such action');
  }
}
