import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { oneOf, subsetOf } from './checks';
import { users } from './identity';
import { tenants } from './tenancy';

// ADR-069: what an endpoint can subscribe to. Names are stable; adding one isn't breaking.
export const WEBHOOK_EVENT_TYPES = [
  'document.authorized',
  'document.not_authorized',
  'document.returned',
  'document.voided',
  'document.reissued',
  'document.email_delivered',
  'document.email_bounced',
  'batch.completed',
] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];
// Sent only to the endpoint that asked for it, so never one an endpoint subscribes to.
export const WEBHOOK_TEST_EVENT = 'webhook.test';
const STORED_EVENT_TYPES = [...WEBHOOK_EVENT_TYPES, WEBHOOK_TEST_EVENT] as const;
export type StoredWebhookEventType = (typeof STORED_EVENT_TYPES)[number];

// Switched off by a person, or by the worker after three days of failures (ADR-069).
export const WEBHOOK_DISABLED_REASONS = ['MANUAL', 'FAILING'] as const;
export type WebhookDisabledReason = (typeof WEBHOOK_DISABLED_REASONS)[number];

// One event to one endpoint: waiting for its next try, answered with a 2xx, out of tries, or
// dropped because the endpoint was switched off or removed before it went.
export const WEBHOOK_DELIVERY_STATUSES = ['PENDING', 'DELIVERED', 'FAILED', 'CANCELLED'] as const;
export type WebhookDeliveryStatus = (typeof WEBHOOK_DELIVERY_STATUSES)[number];

// How one try ended. ADDRESS_REFUSED: the host resolved to a private or reserved address.
export const WEBHOOK_ATTEMPT_OUTCOMES = [
  'DELIVERED',
  'HTTP_ERROR',
  'TIMEOUT',
  'NETWORK_ERROR',
  'ADDRESS_REFUSED',
] as const;
export type WebhookAttemptOutcome = (typeof WEBHOOK_ATTEMPT_OUTCOMES)[number];

// ADR-069: where a company wants its events. The real company's and its twin's are apart, like
// API keys, and a twin reset keeps them. The secret is encrypted with the certificate key (ADR-052)
// because signing needs it back; it is shown once. Never deleted: removed_at hides it.
export const webhookEndpoints = pgTable(
  'webhook_endpoints',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    url: text('url').notNull(),
    description: text('description'),
    events: text('events').array().notNull(),
    secret: text('secret').notNull(),
    // After a rotation the old secret signs too, until then (ADR-069).
    previousSecret: text('previous_secret'),
    previousSecretUntil: timestamp('previous_secret_until', { withTimezone: true }),
    active: boolean('active').default(true).notNull(),
    disabledReason: text('disabled_reason', { enum: WEBHOOK_DISABLED_REASONS }),
    // The first failed try since the last delivered one; three days of it switch it off.
    failingSince: timestamp('failing_since', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    removedAt: timestamp('removed_at', { withTimezone: true }),
  },
  (table) => [
    check('webhook_endpoints_url_check', sql`url ~ '^https://' AND length(url) <= 2000`),
    check(
      'webhook_endpoints_description_check',
      sql`description IS NULL OR length(description) BETWEEN 1 AND 200`,
    ),
    check(
      'webhook_endpoints_events_check',
      sql`cardinality(events) > 0 AND ${subsetOf('events', WEBHOOK_EVENT_TYPES)}`,
    ),
    check(
      'webhook_endpoints_disabled_reason_check',
      sql`disabled_reason IS NULL OR ${oneOf('disabled_reason', WEBHOOK_DISABLED_REASONS)}`,
    ),
    check('webhook_endpoints_active_check', sql`active = (disabled_reason IS NULL)`),
    check(
      'webhook_endpoints_previous_check',
      sql`(previous_secret IS NULL) = (previous_secret_until IS NULL)`,
    ),
    index('webhook_endpoints_tenant_id').on(table.tenantId, table.id),
  ],
);

// One thing that happened, written in the transaction that made it happen. `payload` is the
// body every endpoint receives, so a retry sends the same bytes. Pruned after
// RETENTION.webhookDays through app_prune_webhooks.
export const webhookEvents = pgTable(
  'webhook_events',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    type: text('type', { enum: STORED_EVENT_TYPES }).notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('webhook_events_type_check', oneOf('type', STORED_EVENT_TYPES)),
    index('webhook_events_created_idx').on(table.createdAt),
  ],
);

// One event to one endpoint, with where its tries stand. Each try is a webhooks.deliver job.
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    eventId: uuid('event_id')
      .notNull()
      .references(() => webhookEvents.id),
    endpointId: uuid('endpoint_id')
      .notNull()
      .references(() => webhookEndpoints.id),
    status: text('status', { enum: WEBHOOK_DELIVERY_STATUSES }).default('PENDING').notNull(),
    attempts: integer('attempts').default(0).notNull(),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    lastOutcome: text('last_outcome', { enum: WEBHOOK_ATTEMPT_OUTCOMES }),
    lastHttpStatus: integer('last_http_status'),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('webhook_deliveries_status_check', oneOf('status', WEBHOOK_DELIVERY_STATUSES)),
    check(
      'webhook_deliveries_outcome_check',
      sql`last_outcome IS NULL OR ${oneOf('last_outcome', WEBHOOK_ATTEMPT_OUTCOMES)}`,
    ),
    check('webhook_deliveries_attempts_check', sql`attempts >= 0`),
    // An endpoint's deliveries, newest first, for its page.
    index('webhook_deliveries_endpoint_idx').on(table.tenantId, table.endpointId, table.id),
    index('webhook_deliveries_event_idx').on(table.eventId),
  ],
);

// ADR-069: the delivery log, one row per try. Never the response's body.
export const webhookAttempts = pgTable(
  'webhook_attempts',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    deliveryId: uuid('delivery_id')
      .notNull()
      .references(() => webhookDeliveries.id),
    attempt: integer('attempt').notNull(),
    outcome: text('outcome', { enum: WEBHOOK_ATTEMPT_OUTCOMES }).notNull(),
    httpStatus: integer('http_status'),
    durationMs: integer('duration_ms').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('webhook_attempts_outcome_check', oneOf('outcome', WEBHOOK_ATTEMPT_OUTCOMES)),
    check('webhook_attempts_attempt_check', sql`attempt >= 1 AND duration_ms >= 0`),
    index('webhook_attempts_delivery_idx').on(table.deliveryId),
  ],
);
