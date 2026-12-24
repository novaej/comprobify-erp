import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './identity';
import { tenants } from './tenancy';

// ADR-068: a company's keys for the public API. A live key belongs to the real company, a test
// key to its twin. Only the SHA-256 of the key is kept; the key itself is shown once. Never
// deleted: revoked. A twin reset keeps them, like the twin's members.
export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    name: text('name').notNull(),
    // The first 12 characters, `cpk_live_AbC`, to tell keys apart on the page.
    prefix: text('prefix').notNull(),
    // Hex SHA-256 of the whole key: what a request is matched on.
    hash: text('hash').notNull(),
    // Permissions, never more than the creator had when it was made.
    scopes: text('scopes').array().notNull(),
    // Null means every issue point (FR-ROLE-2).
    issuePointIds: uuid('issue_point_ids').array(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    // Written at most once a minute by the API.
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedBy: uuid('revoked_by').references(() => users.id),
  },
  (table) => [
    check('api_keys_name_check', sql`length(name) BETWEEN 1 AND 80`),
    check('api_keys_prefix_check', sql`prefix ~ '^cpk_(live|test)_[0-9A-Za-z]{3}$'`),
    check('api_keys_hash_check', sql`hash ~ '^[0-9a-f]{64}$'`),
    check('api_keys_scopes_check', sql`cardinality(scopes) > 0`),
    check('api_keys_revoked_check', sql`(revoked_at IS NULL) = (revoked_by IS NULL)`),
    // A request finds its key by hash, before it knows the company (app_resolve_api_key).
    uniqueIndex('api_keys_hash_idx').on(table.hash),
    // The company's list, newest first.
    index('api_keys_tenant_id').on(table.tenantId, table.id),
  ],
);
