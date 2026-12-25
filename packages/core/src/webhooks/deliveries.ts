import {
  and,
  eq,
  schema,
  sql,
  type Database,
  type StoredWebhookEventType,
  type WebhookAttemptOutcome,
  type WebhookDeliveryStatus,
} from '@comprobify/db';
import { z } from 'zod';
import {
  cursorInput,
  keysetPage,
  type ActorContext,
  type CursorValue,
  type KeysetPage,
} from '../kernel';
import { canManageWebhooks } from './endpoints';

export const WEBHOOK_DELIVERIES_PAGE_SIZE = 25;

export type WebhookDeliveryRow = {
  id: string;
  eventId: string;
  eventType: StoredWebhookEventType;
  status: WebhookDeliveryStatus;
  attempts: number;
  lastOutcome: WebhookAttemptOutcome | null;
  lastHttpStatus: number | null;
  nextAttemptAt: Date | null;
  deliveredAt: Date | null;
  createdAt: Date;
};

export const webhookDeliveriesInput = z.object({
  endpointId: z.uuid(),
  after: cursorInput,
  before: cursorInput,
});

// One endpoint's deliveries, newest first, for the screen that shows them and resends one. By id,
// a uuidv7, exact where a timestamp read back loses its microseconds.
export async function listWebhookDeliveries(
  ctx: ActorContext,
  db: Database,
  raw: z.input<typeof webhookDeliveriesInput>,
): Promise<KeysetPage<WebhookDeliveryRow>> {
  canManageWebhooks(ctx);
  const input = webhookDeliveriesInput.parse(raw);
  const { webhookDeliveries, webhookEvents } = schema;
  return db.withTenant({ tenantId: ctx.tenantId }, ({ db: tx }) =>
    keysetPage(
      [{ expr: sql`${webhookDeliveries.id}`, direction: 'desc' }],
      input,
      WEBHOOK_DELIVERIES_PAGE_SIZE,
      async (seek, order, limit) => {
        return tx
          .select({
            id: webhookDeliveries.id,
            eventId: webhookDeliveries.eventId,
            eventType: webhookEvents.type,
            status: webhookDeliveries.status,
            attempts: webhookDeliveries.attempts,
            lastOutcome: webhookDeliveries.lastOutcome,
            lastHttpStatus: webhookDeliveries.lastHttpStatus,
            nextAttemptAt: webhookDeliveries.nextAttemptAt,
            deliveredAt: webhookDeliveries.deliveredAt,
            createdAt: webhookDeliveries.createdAt,
          })
          .from(webhookDeliveries)
          .innerJoin(webhookEvents, eq(webhookEvents.id, webhookDeliveries.eventId))
          .where(and(eq(webhookDeliveries.endpointId, input.endpointId), seek))
          .orderBy(...order)
          .limit(limit);
      },
      (row): CursorValue[] => [row.id],
    ),
  );
}
