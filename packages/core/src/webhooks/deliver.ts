import type { Logger } from '@comprobify/config/logger';
import { and, eq, schema, sql, type Database, type Tx } from '@comprobify/db';
import { recordAudit } from '../audit';
import type { KeyCipher } from '../certificates';
import type { Clock } from '../kernel';
import { announce } from '../notifications';
import type { WebhookClient } from './client';
import { cancelPendingDeliveries } from './endpoints';
import { webhookBody, type WebhookJobs } from './events';
import { webhookHeaders } from './signing';

// ADR-069: after the first try, these waits; out of them, the delivery has failed. About 21
// hours in all, inside the three days an endpoint may fail before it is switched off.
export const WEBHOOK_RETRY_DELAYS_MS = [
  60_000,
  5 * 60_000,
  30 * 60_000,
  2 * 3_600_000,
  6 * 3_600_000,
  12 * 3_600_000,
];
export const WEBHOOK_MAX_ATTEMPTS = WEBHOOK_RETRY_DELAYS_MS.length + 1;
// Failing everything this long switches an endpoint off, and its company is told.
export const WEBHOOK_FAILING_OFF_MS = 3 * 24 * 3_600_000;

export type DeliverDeps = {
  db: Database;
  jobs: WebhookJobs;
  client: WebhookClient;
  keyCipher: KeyCipher;
  clock: Clock;
  logger: Pick<Logger, 'info' | 'warn'>;
};

export type DeliveryRef = { tenantId: string; deliveryId: string };

const labelOf = (url: string, description: string | null) => description ?? new URL(url).hostname;

async function load(tx: Tx, ref: DeliveryRef) {
  const { webhookDeliveries, webhookEvents, webhookEndpoints } = schema;
  const [row] = await tx.db
    .select({
      delivery: webhookDeliveries,
      event: webhookEvents,
      endpoint: webhookEndpoints,
    })
    .from(webhookDeliveries)
    .innerJoin(webhookEvents, eq(webhookEvents.id, webhookDeliveries.eventId))
    .innerJoin(webhookEndpoints, eq(webhookEndpoints.id, webhookDeliveries.endpointId))
    .where(
      and(eq(webhookDeliveries.id, ref.deliveryId), eq(webhookDeliveries.tenantId, ref.tenantId)),
    )
    .for('update', { of: webhookDeliveries });
  return row;
}

// One try. Re-reads the delivery and acts only while it is pending (NFR-JOB-1); the request goes
// out with no transaction open, so a slow receiver never holds a lock.
export async function deliverWebhook(deps: DeliverDeps, ref: DeliveryRef): Promise<void> {
  const { db, clock } = deps;
  const ready = await db.withTenant({ tenantId: ref.tenantId }, async (tx) => {
    const row = await load(tx, ref);
    if (row?.delivery.status !== 'PENDING') return null;
    // Switching off cancels what waits; this catches a job that was already running then.
    if (!row.endpoint.active || row.endpoint.removedAt) {
      await tx.db
        .update(schema.webhookDeliveries)
        .set({ status: 'CANCELLED', nextAttemptAt: null, updatedAt: sql`now()` })
        .where(eq(schema.webhookDeliveries.id, row.delivery.id));
      return null;
    }
    return row;
  });
  if (!ready) return;

  const now = clock.now();
  const { endpoint, event, delivery } = ready;
  const secrets = [deps.keyCipher.decrypt(endpoint.secret)];
  if (endpoint.previousSecret && endpoint.previousSecretUntil && endpoint.previousSecretUntil > now)
    secrets.push(deps.keyCipher.decrypt(endpoint.previousSecret));
  const body = webhookBody(event);
  const result = await deps.client.send({
    url: endpoint.url,
    headers: webhookHeaders(secrets, event.id, Math.floor(now.getTime() / 1000), body),
    body,
    tenantId: ref.tenantId,
  });

  await db.withTenant({ tenantId: ref.tenantId }, async (tx) => {
    const row = await load(tx, ref);
    // Another try finished first; this one's outcome is still a fact worth keeping.
    const attempt = (row?.delivery.attempts ?? delivery.attempts) + 1;
    await tx.db.insert(schema.webhookAttempts).values({
      tenantId: ref.tenantId,
      deliveryId: ref.deliveryId,
      attempt,
      outcome: result.outcome,
      httpStatus: result.httpStatus,
      durationMs: result.durationMs,
    });
    if (row?.delivery.status !== 'PENDING') return;
    const delivered = result.outcome === 'DELIVERED';
    const retryIn = WEBHOOK_RETRY_DELAYS_MS[attempt - 1];
    const nextAttemptAt = !delivered && retryIn ? new Date(now.getTime() + retryIn) : null;
    await tx.db
      .update(schema.webhookDeliveries)
      .set({
        status: delivered ? 'DELIVERED' : nextAttemptAt ? 'PENDING' : 'FAILED',
        attempts: attempt,
        nextAttemptAt,
        lastOutcome: result.outcome,
        lastHttpStatus: result.httpStatus,
        deliveredAt: delivered ? now : null,
        updatedAt: sql`now()`,
      })
      .where(eq(schema.webhookDeliveries.id, ref.deliveryId));
    if (nextAttemptAt)
      await deps.jobs.enqueue(tx, 'webhooks.deliver', ref, { startAfter: nextAttemptAt });
    await trackFailures(deps, tx, row.endpoint, delivered, now);
  });
}

// A delivered try clears the endpoint's failing streak; a failed one starts it, and three days of
// it switch the endpoint off and tell the company (ADR-069).
async function trackFailures(
  deps: DeliverDeps,
  tx: Tx,
  endpoint: typeof schema.webhookEndpoints.$inferSelect,
  delivered: boolean,
  now: Date,
): Promise<void> {
  const { webhookEndpoints } = schema;
  if (delivered) {
    if (endpoint.failingSince)
      await tx.db
        .update(webhookEndpoints)
        .set({ failingSince: null })
        .where(eq(webhookEndpoints.id, endpoint.id));
    return;
  }
  const since = endpoint.failingSince ?? now;
  if (!endpoint.failingSince)
    await tx.db
      .update(webhookEndpoints)
      .set({ failingSince: now })
      .where(eq(webhookEndpoints.id, endpoint.id));
  if (!endpoint.active || now.getTime() - since.getTime() < WEBHOOK_FAILING_OFF_MS) return;

  const label = labelOf(endpoint.url, endpoint.description);
  await tx.db
    .update(webhookEndpoints)
    .set({ active: false, disabledReason: 'FAILING', updatedAt: sql`now()` })
    .where(eq(webhookEndpoints.id, endpoint.id));
  await cancelPendingDeliveries(tx.db, endpoint.id);
  await recordAudit(tx.db, {
    tenantId: endpoint.tenantId,
    actorUserId: null,
    action: 'webhook_endpoint.disabled',
    details: { label, reason: 'FAILING' },
  });
  await announce(deps.jobs, tx, {
    tenantId: endpoint.tenantId,
    type: 'WEBHOOK_DISABLED',
    params: { name: label },
    link: '/integrations',
  });
  deps.logger.warn('Webhook endpoint switched off after three days of failures', {
    event: 'webhook.endpoint_disabled',
    tenantId: endpoint.tenantId,
  });
}
