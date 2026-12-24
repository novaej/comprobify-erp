import {
  and,
  eq,
  isNull,
  schema,
  sql,
  type StoredWebhookEventType,
  type Tx,
  type WebhookEventType,
} from '@comprobify/db';
import { loadEntitlements } from '../entitlements';
import type { Jobs } from '../jobs';

export type WebhookJobs = Pick<Jobs, 'enqueue'>;

// What every endpoint receives (ADR-069): small and stable. The client fetches the rest with its
// key. Built from the stored row, so a retry sends the same bytes the first try did.
export function webhookBody(event: {
  id: string;
  type: StoredWebhookEventType;
  createdAt: Date;
  payload: Record<string, unknown>;
}): string {
  return JSON.stringify({
    id: event.id,
    type: event.type,
    createdAt: event.createdAt.toISOString(),
    data: event.payload,
  });
}

// One delivery per endpoint, each with its first try queued in the caller's transaction (rule 10).
export async function queueDeliveries(
  jobs: WebhookJobs,
  tx: Tx,
  tenantId: string,
  eventId: string,
  endpointIds: string[],
): Promise<string[]> {
  if (endpointIds.length === 0) return [];
  const { webhookDeliveries } = schema;
  const rows = await tx.db
    .insert(webhookDeliveries)
    .values(endpointIds.map((endpointId) => ({ tenantId, eventId, endpointId })))
    .returning({ id: webhookDeliveries.id });
  for (const row of rows)
    await jobs.enqueue(tx, 'webhooks.deliver', { tenantId, deliveryId: row.id });
  return rows.map((row) => row.id);
}

// Something an endpoint may want happened: written in the transaction that made it happen, so a
// change that rolls back leaves no event, and a committed one always has its deliveries queued.
// Nothing is written when no active endpoint wants it, or the plan has no webhooks.
export async function emitWebhookEvent(
  jobs: WebhookJobs,
  tx: Tx,
  input: {
    tenantId: string;
    type: WebhookEventType;
    data: Record<string, unknown>;
    now: Date;
  },
): Promise<string | null> {
  const { webhookEndpoints, webhookEvents } = schema;
  const endpoints = await tx.db
    .select({ id: webhookEndpoints.id })
    .from(webhookEndpoints)
    .where(
      and(
        eq(webhookEndpoints.tenantId, input.tenantId),
        eq(webhookEndpoints.active, true),
        isNull(webhookEndpoints.removedAt),
        sql`${input.type} = ANY(${webhookEndpoints.events})`,
      ),
    );
  if (endpoints.length === 0) return null;
  const entitlements = await loadEntitlements(tx.db, input.tenantId, input.now);
  if (!entitlements.features.includes('WEBHOOKS')) return null;
  const [event] = await tx.db
    .insert(webhookEvents)
    .values({ tenantId: input.tenantId, type: input.type, payload: input.data })
    .returning({ id: webhookEvents.id });
  await queueDeliveries(
    jobs,
    tx,
    input.tenantId,
    event!.id,
    endpoints.map((endpoint) => endpoint.id),
  );
  return event!.id;
}
