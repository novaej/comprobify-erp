import { randomBytes } from 'node:crypto';
import {
  WEBHOOK_EVENT_TYPES,
  and,
  count,
  desc,
  eq,
  isNull,
  schema,
  sql,
  type Database,
  type Tx,
  type WebhookDisabledReason,
  type WebhookEventType,
} from '@comprobify/db';
import { z } from 'zod';
import { auditActor, recordAudit } from '../audit';
import type { KeyCipher } from '../certificates';
import {
  DomainError,
  requireFeature,
  requirePermission,
  requireWithinLimit,
  type ActorContext,
} from '../kernel';
import { checkWebhookUrl } from './address';

// After a rotation the old secret keeps signing beside the new one this long (ADR-069).
export const PREVIOUS_SECRET_HOURS = 24;

export type WebhookDeps = { keyCipher: KeyCipher };

// Standard Webhooks' form: `whsec_` and the base64 of the 32 bytes HMAC is keyed with.
export const newWebhookSecret = () => `whsec_${randomBytes(32).toString('base64')}`;

export function canManageWebhooks(ctx: ActorContext) {
  requireFeature(ctx, 'WEBHOOKS');
  requirePermission(ctx, 'webhooks.manage');
}

// What the activity log calls an endpoint: never its path or query, which can hold a token.
const labelOf = (url: string, description: string | null) => description ?? new URL(url).hostname;

export type WebhookEndpointView = {
  id: string;
  url: string;
  description: string | null;
  events: WebhookEventType[];
  active: boolean;
  disabledReason: WebhookDisabledReason | null;
  failingSince: Date | null;
  // While the old secret still signs, after a rotation.
  previousSecretUntil: Date | null;
  createdByName: string | null;
  createdAt: Date;
};

// What the screens read of an endpoint; the secrets never leave core.
async function readEndpoints(ctx: ActorContext, db: Database, id?: string) {
  return db.withTenant({ tenantId: ctx.tenantId }, async ({ db: tx }) => {
    const { webhookEndpoints, users } = schema;
    const rows = await tx
      .select({
        id: webhookEndpoints.id,
        url: webhookEndpoints.url,
        description: webhookEndpoints.description,
        events: webhookEndpoints.events,
        active: webhookEndpoints.active,
        disabledReason: webhookEndpoints.disabledReason,
        failingSince: webhookEndpoints.failingSince,
        previousSecretUntil: webhookEndpoints.previousSecretUntil,
        createdByName: users.name,
        createdAt: webhookEndpoints.createdAt,
      })
      .from(webhookEndpoints)
      .leftJoin(users, eq(users.id, webhookEndpoints.createdBy))
      .where(and(isNull(webhookEndpoints.removedAt), id ? eq(webhookEndpoints.id, id) : undefined))
      .orderBy(desc(webhookEndpoints.id));
    const now = ctx.clock.now();
    return rows.map((row): WebhookEndpointView => ({
      ...row,
      events: row.events as WebhookEventType[],
      previousSecretUntil:
        row.previousSecretUntil && row.previousSecretUntil > now ? row.previousSecretUntil : null,
    }));
  });
}

// The company's endpoints, newest first; removed ones are gone from it.
export async function listWebhookEndpoints(
  ctx: ActorContext,
  db: Database,
): Promise<WebhookEndpointView[]> {
  canManageWebhooks(ctx);
  return readEndpoints(ctx, db);
}

export async function getWebhookEndpoint(
  ctx: ActorContext,
  db: Database,
  raw: { id: string },
): Promise<WebhookEndpointView> {
  canManageWebhooks(ctx);
  // A hand-edited address with no uuid in it is just not found.
  const id = z.uuid().safeParse(raw.id);
  const [row] = id.success ? await readEndpoints(ctx, db, id.data) : [];
  if (!row) throw new DomainError('WEBHOOK_ENDPOINT_NOT_FOUND', 'No such webhook endpoint');
  return row;
}

const urlField = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .transform((value) => checkWebhookUrl(value).toString());
const eventsField = z
  .array(z.enum(WEBHOOK_EVENT_TYPES))
  .min(1)
  .transform((events) => WEBHOOK_EVENT_TYPES.filter((type) => events.includes(type)));
const descriptionField = z
  .string()
  .trim()
  .max(200)
  .nullish()
  .transform((value) => value || null);

export const webhookEndpointInput = z.object({
  url: urlField,
  events: eventsField,
  description: descriptionField,
});
export type WebhookEndpointInput = z.input<typeof webhookEndpointInput>;

const actorOf = (ctx: ActorContext) => {
  if (!ctx.userId) throw new DomainError('FORBIDDEN', 'Only a person manages webhooks');
  return ctx.userId;
};

// The secret is returned here and by a rotation, never again.
export async function createWebhookEndpoint(
  ctx: ActorContext,
  db: Database,
  raw: WebhookEndpointInput,
  deps: WebhookDeps,
): Promise<{ id: string; secret: string }> {
  canManageWebhooks(ctx);
  const createdBy = actorOf(ctx);
  const input = webhookEndpointInput.parse(raw);
  return db.withTenant({ tenantId: ctx.tenantId }, async ({ db: tx }) => {
    const { webhookEndpoints } = schema;
    const [existing] = await tx
      .select({ n: count() })
      .from(webhookEndpoints)
      .where(isNull(webhookEndpoints.removedAt));
    requireWithinLimit(ctx.entitlements, 'WEBHOOK_ENDPOINTS_MAX', existing?.n ?? 0);
    const secret = newWebhookSecret();
    const [row] = await tx
      .insert(webhookEndpoints)
      .values({
        tenantId: ctx.tenantId,
        url: input.url,
        description: input.description,
        events: input.events,
        secret: deps.keyCipher.encrypt(secret),
        createdBy,
      })
      .returning({ id: webhookEndpoints.id });
    await recordAudit(tx, {
      tenantId: ctx.tenantId,
      ...auditActor(ctx),
      action: 'webhook_endpoint.created',
      details: { label: labelOf(input.url, input.description), events: input.events },
    });
    return { id: row!.id, secret };
  });
}

// The row, locked, or not found: a removed endpoint can't be changed.
async function lockedEndpoint(tx: Tx['db'], id: string) {
  const [row] = await tx
    .select()
    .from(schema.webhookEndpoints)
    .where(and(eq(schema.webhookEndpoints.id, id), isNull(schema.webhookEndpoints.removedAt)))
    .for('update');
  if (!row) throw new DomainError('WEBHOOK_ENDPOINT_NOT_FOUND', 'No such webhook endpoint');
  return row;
}

// Off means nothing more is sent: what waits is dropped now, so the page never shows a next try
// that won't happen. The queued jobs find it no longer pending and stop (NFR-JOB-1).
export async function cancelPendingDeliveries(tx: Tx['db'], endpointId: string): Promise<void> {
  await tx
    .update(schema.webhookDeliveries)
    .set({ status: 'CANCELLED', nextAttemptAt: null, updatedAt: sql`now()` })
    .where(
      and(
        eq(schema.webhookDeliveries.endpointId, endpointId),
        eq(schema.webhookDeliveries.status, 'PENDING'),
      ),
    );
}

export const updateWebhookEndpointInput = webhookEndpointInput.extend({ id: z.uuid() });

export async function updateWebhookEndpoint(
  ctx: ActorContext,
  db: Database,
  raw: z.input<typeof updateWebhookEndpointInput>,
): Promise<void> {
  canManageWebhooks(ctx);
  actorOf(ctx);
  const input = updateWebhookEndpointInput.parse(raw);
  await db.withTenant({ tenantId: ctx.tenantId }, async ({ db: tx }) => {
    await lockedEndpoint(tx, input.id);
    await tx
      .update(schema.webhookEndpoints)
      .set({
        url: input.url,
        description: input.description,
        events: input.events,
        updatedAt: sql`now()`,
      })
      .where(eq(schema.webhookEndpoints.id, input.id));
    await recordAudit(tx, {
      tenantId: ctx.tenantId,
      ...auditActor(ctx),
      action: 'webhook_endpoint.updated',
      details: { label: labelOf(input.url, input.description), events: input.events },
    });
  });
}

const idInput = z.object({ id: z.uuid() });

// A new secret, with the old one still signing for PREVIOUS_SECRET_HOURS so the receiver can
// switch without losing a delivery.
export async function rotateWebhookSecret(
  ctx: ActorContext,
  db: Database,
  raw: z.input<typeof idInput>,
  deps: WebhookDeps,
): Promise<{ secret: string; previousSecretUntil: Date }> {
  canManageWebhooks(ctx);
  actorOf(ctx);
  const { id } = idInput.parse(raw);
  return db.withTenant({ tenantId: ctx.tenantId }, async ({ db: tx }) => {
    const row = await lockedEndpoint(tx, id);
    const secret = newWebhookSecret();
    const previousSecretUntil = new Date(
      ctx.clock.now().getTime() + PREVIOUS_SECRET_HOURS * 3_600_000,
    );
    await tx
      .update(schema.webhookEndpoints)
      .set({
        secret: deps.keyCipher.encrypt(secret),
        previousSecret: row.secret,
        previousSecretUntil,
        updatedAt: sql`now()`,
      })
      .where(eq(schema.webhookEndpoints.id, id));
    await recordAudit(tx, {
      tenantId: ctx.tenantId,
      ...auditActor(ctx),
      action: 'webhook_endpoint.secret_rotated',
      details: { label: labelOf(row.url, row.description) },
    });
    return { secret, previousSecretUntil };
  });
}

export const setWebhookEndpointActiveInput = idInput.extend({ active: z.boolean() });

// Switched back on, it starts afresh: the three days of failures count from the next one.
export async function setWebhookEndpointActive(
  ctx: ActorContext,
  db: Database,
  raw: z.input<typeof setWebhookEndpointActiveInput>,
): Promise<void> {
  canManageWebhooks(ctx);
  actorOf(ctx);
  const input = setWebhookEndpointActiveInput.parse(raw);
  await db.withTenant({ tenantId: ctx.tenantId }, async ({ db: tx }) => {
    const row = await lockedEndpoint(tx, input.id);
    if (row.active === input.active) return;
    await tx
      .update(schema.webhookEndpoints)
      .set({
        active: input.active,
        disabledReason: input.active ? null : 'MANUAL',
        failingSince: null,
        updatedAt: sql`now()`,
      })
      .where(eq(schema.webhookEndpoints.id, input.id));
    if (!input.active) await cancelPendingDeliveries(tx, input.id);
    await recordAudit(tx, {
      tenantId: ctx.tenantId,
      ...auditActor(ctx),
      action: input.active ? 'webhook_endpoint.enabled' : 'webhook_endpoint.disabled',
      details: { label: labelOf(row.url, row.description) },
    });
  });
}

// Gone from the page and the limit; its deliveries stay in the log until they're pruned.
export async function removeWebhookEndpoint(
  ctx: ActorContext,
  db: Database,
  raw: z.input<typeof idInput>,
): Promise<void> {
  canManageWebhooks(ctx);
  actorOf(ctx);
  const { id } = idInput.parse(raw);
  await db.withTenant({ tenantId: ctx.tenantId }, async ({ db: tx }) => {
    const row = await lockedEndpoint(tx, id);
    await tx
      .update(schema.webhookEndpoints)
      .set({
        active: false,
        disabledReason: row.disabledReason ?? 'MANUAL',
        removedAt: ctx.clock.now(),
        updatedAt: sql`now()`,
      })
      .where(eq(schema.webhookEndpoints.id, id));
    await cancelPendingDeliveries(tx, id);
    await recordAudit(tx, {
      tenantId: ctx.tenantId,
      ...auditActor(ctx),
      action: 'webhook_endpoint.removed',
      details: { label: labelOf(row.url, row.description) },
    });
  });
}
