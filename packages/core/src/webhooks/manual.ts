import {
  WEBHOOK_TEST_EVENT,
  and,
  eq,
  isNull,
  schema,
  type Database,
  type Tx,
} from '@comprobify/db';
import { z } from 'zod';
import { DomainError, type ActorContext } from '../kernel';
import { canManageWebhooks } from './endpoints';
import { queueDeliveries, type WebhookJobs } from './events';

const idInput = z.object({ id: z.uuid() });

// Only an active endpoint is sent anything; a switched-off one would drop it unsent.
async function activeEndpoint(tx: Tx, id: string) {
  const { webhookEndpoints } = schema;
  const [row] = await tx.db
    .select({ id: webhookEndpoints.id, active: webhookEndpoints.active })
    .from(webhookEndpoints)
    .where(and(eq(webhookEndpoints.id, id), isNull(webhookEndpoints.removedAt)));
  if (!row) throw new DomainError('WEBHOOK_ENDPOINT_NOT_FOUND', 'No such webhook endpoint');
  if (!row.active)
    throw new DomainError('WEBHOOK_ENDPOINT_INACTIVE', 'Switch the endpoint on to send it events');
  return row;
}

// ADR-069: an event of its own type, to this endpoint only, so the receiver can check its
// signature before real events arrive. Signed and retried like any other.
export async function sendTestWebhook(
  ctx: ActorContext,
  db: Database,
  jobs: WebhookJobs,
  raw: z.input<typeof idInput>,
): Promise<{ eventId: string }> {
  canManageWebhooks(ctx);
  const { id } = idInput.parse(raw);
  return db.withTenant({ tenantId: ctx.tenantId }, async (tx) => {
    await activeEndpoint(tx, id);
    const [event] = await tx.db
      .insert(schema.webhookEvents)
      .values({
        tenantId: ctx.tenantId,
        type: WEBHOOK_TEST_EVENT,
        payload: { message: 'Comprobify webhook test' },
      })
      .returning({ id: schema.webhookEvents.id });
    await queueDeliveries(jobs, tx, ctx.tenantId, event!.id, [id]);
    return { eventId: event!.id };
  });
}

// The same event again, as a new delivery with its own tries. Same id, so a receiver that already
// has it drops the copy (Standard Webhooks).
export async function resendWebhookDelivery(
  ctx: ActorContext,
  db: Database,
  jobs: WebhookJobs,
  raw: z.input<typeof idInput>,
): Promise<{ deliveryId: string }> {
  canManageWebhooks(ctx);
  const { id } = idInput.parse(raw);
  return db.withTenant({ tenantId: ctx.tenantId }, async (tx) => {
    const { webhookDeliveries } = schema;
    const [delivery] = await tx.db
      .select({
        eventId: webhookDeliveries.eventId,
        endpointId: webhookDeliveries.endpointId,
        status: webhookDeliveries.status,
      })
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.id, id));
    if (!delivery) throw new DomainError('WEBHOOK_DELIVERY_NOT_FOUND', 'No such delivery');
    if (delivery.status === 'PENDING')
      throw new DomainError('WEBHOOK_DELIVERY_PENDING', 'This delivery is still being tried');
    await activeEndpoint(tx, delivery.endpointId);
    const [created] = await queueDeliveries(jobs, tx, ctx.tenantId, delivery.eventId, [
      delivery.endpointId,
    ]);
    return { deliveryId: created! };
  });
}
