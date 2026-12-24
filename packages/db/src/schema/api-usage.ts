import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { apiKeys } from './api-keys';
import { tenants } from './tenancy';

// ADR-067: the API's requests a key made each day, by how they ended, for the Integraciones page.
// Kept 2 years, pruned only through app_prune_api_key_usage.
export const apiKeyUsage = pgTable(
  'api_key_usage',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    apiKeyId: uuid('api_key_id')
      .notNull()
      .references(() => apiKeys.id),
    // Ecuador's calendar day.
    day: date('day').notNull(),
    // 2xx and 3xx, 4xx, 5xx.
    succeeded: integer('succeeded').default(0).notNull(),
    refused: integer('refused').default(0).notNull(),
    failed: integer('failed').default(0).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.apiKeyId, table.day] }),
    check('api_key_usage_counts_check', sql`succeeded >= 0 AND refused >= 0 AND failed >= 0`),
  ],
);

// ADR-067: the rate limiter's fixed windows, one row a company and one a key, rewritten in place
// each minute. Unlogged (the migration makes it so): a crash forgetting a minute's counts is fine.
export const apiRateWindows = pgTable(
  'api_rate_windows',
  {
    tenantId: uuid('tenant_id').notNull(),
    // The company's own id for its shared window, or a key's id.
    subject: uuid('subject').notNull(),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    count: integer('count').notNull(),
  },
  (table) => [primaryKey({ columns: [table.tenantId, table.subject] })],
);

// ADR-067: what a POST with an Idempotency-Key answered, for 24 hours, so a client retrying after
// a lost answer gets the same one. Documents keep their own column, which lasts as long as they
// do. Pruned only through app_prune_api_idempotency.
export const apiIdempotency = pgTable(
  'api_idempotency',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    key: text('key').notNull(),
    // The route and body it came with: the same key with another request is refused.
    requestHash: text('request_hash').notNull(),
    // Null while the first request is still running.
    status: integer('status'),
    body: jsonb('body').$type<unknown>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.key] }),
    check('api_idempotency_key_check', sql`length(key) BETWEEN 1 AND 100`),
    check('api_idempotency_hash_check', sql`request_hash ~ '^[0-9a-f]{64}$'`),
    index('api_idempotency_created_idx').on(table.createdAt),
  ],
);
