import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { oneOf } from './checks';
import { users } from './identity';
import { tenants } from './tenancy';

// ADR-070, ADR-074: what an assistant may do on the company, always in two steps. A write tool
// stores the action and its input here and returns a preview; only confirm_action runs it, once,
// within ten minutes, as the same user through the same assistant.
export const ASSISTANT_ACTIONS = [
  'invoice.issue',
  'document.void',
  'payment.record',
  'stock.adjust',
] as const;
export type AssistantAction = (typeof ASSISTANT_ACTIONS)[number];

export const assistantConfirmations = pgTable(
  'assistant_confirmations',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    // The assistant (an OAuth client id) the preview was made for; only it may confirm.
    clientId: text('client_id').notNull(),
    action: text('action', { enum: ASSISTANT_ACTIONS }).notNull(),
    // The validated input, which is what runs: a confirmation can't run anything else.
    input: jsonb('input').$type<Record<string, unknown>>().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    // DONE, or the error code it ran into.
    outcome: text('outcome'),
    result: jsonb('result').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('assistant_confirmations_action_check', oneOf('action', ASSISTANT_ACTIONS)),
    index('assistant_confirmations_created_idx').on(table.createdAt),
    index('assistant_confirmations_tenant_idx').on(table.tenantId, table.id),
  ],
);
