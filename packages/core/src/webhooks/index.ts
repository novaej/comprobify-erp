// ADR-069: outbound webhooks. Endpoints a company manages, the events its changes write, and
// their delivery by the worker.
export { checkWebhookUrl, isBlockedAddress } from './address';
// The catalogs the screens list, from the schema that checks them.
export {
  WEBHOOK_ATTEMPT_OUTCOMES,
  WEBHOOK_DELIVERY_STATUSES,
  WEBHOOK_EVENT_TYPES,
  WEBHOOK_TEST_EVENT,
} from '@comprobify/db';
export {
  canManageWebhooks,
  createWebhookEndpoint,
  getWebhookEndpoint,
  listWebhookEndpoints,
  newWebhookSecret,
  PREVIOUS_SECRET_HOURS,
  removeWebhookEndpoint,
  rotateWebhookSecret,
  setWebhookEndpointActive,
  setWebhookEndpointActiveInput,
  updateWebhookEndpoint,
  updateWebhookEndpointInput,
  webhookEndpointInput,
} from './endpoints';
export type { WebhookDeps, WebhookEndpointInput, WebhookEndpointView } from './endpoints';
export {
  listWebhookDeliveries,
  WEBHOOK_DELIVERIES_PAGE_SIZE,
  webhookDeliveriesInput,
} from './deliveries';
export type { WebhookDeliveryRow } from './deliveries';
export { createWebhookClient, WEBHOOK_TIMEOUT_MS } from './client';
export type { Resolve, WebhookClient, WebhookRequest, WebhookResult } from './client';
export {
  deliverWebhook,
  WEBHOOK_FAILING_OFF_MS,
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_RETRY_DELAYS_MS,
} from './deliver';
export type { DeliverDeps, DeliveryRef } from './deliver';
export { emitWebhookEvent, webhookBody } from './events';
export type { WebhookJobs } from './events';
export { resendWebhookDelivery, sendTestWebhook } from './manual';
export { pruneWebhooks, WEBHOOK_PRUNE_BATCH } from './prune';
export { signWebhook, verifyWebhook, webhookHeaders } from './signing';
