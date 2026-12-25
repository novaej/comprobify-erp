import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { oneOf } from './checks';
import { users } from './identity';
import { TENANT_MODES } from './tenancy';

// FR-NOT-1, FR-NOT-2 (ADR-036). The names of what can be notified: the CHECK below and core's
// catalogue (channels, defaults, audience) both come from this list, and core's catalogue is
// typed over it, so a type can't exist in one place only (rule 17).
export const NOTIFICATION_TYPES = [
  // The renewal cycle (ADR-032) and what changes an open payment's total (ADR-034, ADR-035).
  'RENEWAL_DUE',
  'GRACE_STARTED',
  'PAST_DUE',
  'MOVED_TO_FREE',
  'PAYMENT_REPRICED',
  'RENEWAL_REPRICED',
  // The operator's decision on a transfer, and a card payment applied (FR-BILL-3).
  'PAYMENT_VERIFIED',
  'PAYMENT_REJECTED',
  // What happened to a document at SRI, and to a batch of them (FR-DOC-4 to FR-DOC-6, FR-BULK-3).
  'DOCUMENT_REJECTED',
  'DOCUMENT_SEND_FAILED',
  'DOCUMENT_OVERDUE',
  'DOCUMENT_REISSUED',
  // Left unsent at a month boundary, for a person to re-issue (FR-DOC-6).
  'DOCUMENT_REISSUE_SKIPPED',
  'DOCUMENTS_AUTHORIZED',
  'BATCH_COMPLETED',
  // The signing certificate running out, and the document quota filling up (FR-NOT-2).
  'CERTIFICATE_EXPIRING',
  'CERTIFICATE_EXPIRED',
  'QUOTA_NEARING',
  'QUOTA_REACHED',
  // What the platform changes under a company, with notice (FR-BILL-6, ADR-011).
  'PRICE_RISE',
  'PLAN_CONTENT_LEAVING',
  'PLAN_LIMIT_LOWERING',
  // An endpoint switched off after three days of failed deliveries (ADR-069).
  'WEBHOOK_DISABLED',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const NOTIFICATION_CHANNELS = ['IN_APP', 'EMAIL'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

const id = () =>
  uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`);

// One event in a company. Text is not stored: it is rendered when shown, from the type and its
// parameters, in the viewer's language. Written in the real company, also for what happened in
// its test copy, which `environment` says.
export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    tenantId: uuid('tenant_id').notNull(),
    type: text('type', { enum: NOTIFICATION_TYPES }).notNull(),
    // Plain strings that fill the message: an amount, an ISO date, a reason code, a name.
    params: jsonb('params').$type<Record<string, string>>().default({}).notNull(),
    // Where it leads, without the language prefix, such as /plan.
    link: text('link').notNull(),
    environment: text('environment', { enum: TENANT_MODES }).notNull(),
    // What the event is about, so a retried job tells the company once (NFR-JOB-1).
    dedupeKey: text('dedupe_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('notifications_tenant_id_unique').on(table.tenantId, table.id),
    uniqueIndex('notifications_dedupe_unique')
      .on(table.tenantId, table.dedupeKey)
      .where(sql`dedupe_key IS NOT NULL`),
    check('notifications_type_check', oneOf('type', NOTIFICATION_TYPES)),
    check('notifications_environment_check', oneOf('environment', TENANT_MODES)),
    // The nightly prune walks every company's oldest rows (ADR-064).
    index('notifications_created_idx').on(table.createdAt),
  ],
);

// Who sees it in the app, and whether they have read it. A member with the in-app channel off
// for the type gets no receipt.
export const notificationReceipts = pgTable(
  'notification_receipts',
  {
    id: id(),
    tenantId: uuid('tenant_id').notNull(),
    notificationId: uuid('notification_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: 'notification_receipts_notification_fk',
      columns: [table.tenantId, table.notificationId],
      foreignColumns: [notifications.tenantId, notifications.id],
    }),
    unique('notification_receipts_one_per_user').on(table.notificationId, table.userId),
    index('notification_receipts_user_recent').on(table.tenantId, table.userId, table.createdAt),
    // A member's list, newest first, page by page (NFR-PERF-4).
    index('notification_receipts_user_id').on(table.tenantId, table.userId, table.id),
    index('notification_receipts_user_unread')
      .on(table.tenantId, table.userId)
      .where(sql`read_at IS NULL`),
  ],
);

// What a member chose, per company, type and channel. Only choices are stored, so a new type's
// defaults reach everyone who never touched it.
export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    id: id(),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    type: text('type', { enum: NOTIFICATION_TYPES }).notNull(),
    channel: text('channel', { enum: NOTIFICATION_CHANNELS }).notNull(),
    enabled: boolean('enabled').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('notification_preferences_one_per_choice').on(
      table.tenantId,
      table.userId,
      table.type,
      table.channel,
    ),
    check('notification_preferences_type_check', oneOf('type', NOTIFICATION_TYPES)),
    check('notification_preferences_channel_check', oneOf('channel', NOTIFICATION_CHANNELS)),
  ],
);

// FR-NOT-2 (ADR-036): what the platform's own operators are told, outside any company. They go
// to every super admin; text is not stored, as for a company's.
export const PLATFORM_NOTIFICATION_TYPES = ['PAYMENT_REPORTED', 'CARD_PAYMENT_APPLIED'] as const;
export type PlatformNotificationType = (typeof PLATFORM_NOTIFICATION_TYPES)[number];

// Platform data: only system context writes it (`app_protect_platform_table`).
export const platformNotifications = pgTable(
  'platform_notifications',
  {
    id: id(),
    type: text('type', { enum: PLATFORM_NOTIFICATION_TYPES }).notNull(),
    // Plain strings that fill the message: the company's name, an amount, a payment code.
    params: jsonb('params').$type<Record<string, string>>().default({}).notNull(),
    link: text('link').notNull(),
    // What the event is about, so a retried job tells the operators once (NFR-JOB-1).
    dedupeKey: text('dedupe_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('platform_notifications_dedupe_unique')
      .on(table.dedupeKey)
      .where(sql`dedupe_key IS NOT NULL`),
    check('platform_notifications_type_check', oneOf('type', PLATFORM_NOTIFICATION_TYPES)),
    index('platform_notifications_recent').on(table.createdAt),
  ],
);

export const platformNotificationReceipts = pgTable(
  'platform_notification_receipts',
  {
    id: id(),
    notificationId: uuid('notification_id')
      .notNull()
      .references(() => platformNotifications.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('platform_notification_receipts_one_per_user').on(table.notificationId, table.userId),
    index('platform_notification_receipts_user_recent').on(table.userId, table.createdAt),
    index('platform_notification_receipts_user_unread')
      .on(table.userId)
      .where(sql`read_at IS NULL`),
  ],
);
