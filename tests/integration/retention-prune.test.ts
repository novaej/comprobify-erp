import { randomUUID } from 'node:crypto';
import {
  createKeyCipher,
  fixedClock,
  onboardOrganization,
  pruneAuditEvents,
  pruneNotifications,
  RETENTION,
  type CreatedOrganization,
} from '@comprobify/core';
import { createTestP12, testRuc } from '@comprobify/core/testing';
import { schema, type Database } from '@comprobify/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appDatabase, testLogger } from './helpers';

// ADR-064: notifications go after 180 days, the activity log after 2 years (ACCOUNT) or 7
// (OPERATIONS), through the two functions that are the app's only way to delete them.
describe('retention: notifications and the activity log', () => {
  const clock = fixedClock('2026-11-10T15:00:00Z');
  let db: Database;
  let org: CreatedOrganization;
  let userId: string;
  const sql = <T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values: unknown[] = [],
  ) => db.withSystem('test: retention prune', ({ executeSql }) => executeSql<T>(text, values));
  // Which of the given rows are still there, by table.
  const STILL_THERE = {
    notifications: 'SELECT id FROM notifications WHERE id = ANY($1)',
    receipts:
      'SELECT notification_id AS id FROM notification_receipts WHERE notification_id = ANY($1)',
    platform: 'SELECT id FROM platform_notifications WHERE id = ANY($1)',
    platformReceipts:
      'SELECT notification_id AS id FROM platform_notification_receipts WHERE notification_id = ANY($1)',
    audit: 'SELECT id FROM audit_events WHERE id = ANY($1)',
  } as const;
  const ids = async (query: keyof typeof STILL_THERE, values: string[]) =>
    (await sql<{ id: string }>(STILL_THERE[query], [values])).rows.map((row) => row.id).sort();

  const notification = async (createdAt: string) => {
    const { rows } = await sql<{ id: string }>(
      `INSERT INTO notifications (tenant_id, type, link, environment, created_at)
       VALUES ($1, 'RENEWAL_DUE', '/plan', 'PRODUCTION', $2) RETURNING id`,
      [org.realTenantId, createdAt],
    );
    const id = rows[0]!.id;
    await sql(
      `INSERT INTO notification_receipts (tenant_id, notification_id, user_id, created_at)
       VALUES ($1, $2, $3, $4)`,
      [org.realTenantId, id, userId, createdAt],
    );
    return id;
  };
  const platformNotification = async (createdAt: string) => {
    const { rows } = await sql<{ id: string }>(
      `INSERT INTO platform_notifications (type, link, created_at)
       VALUES ('PAYMENT_REPORTED', '/admin/payments', $1) RETURNING id`,
      [createdAt],
    );
    const id = rows[0]!.id;
    await sql(
      `INSERT INTO platform_notification_receipts (notification_id, user_id, created_at)
       VALUES ($1, $2, $3)`,
      [id, userId, createdAt],
    );
    return id;
  };
  const audit = async (action: string, occurredAt: string) => {
    const { rows } = await sql<{ id: string }>(
      `INSERT INTO audit_events (tenant_id, action, details, occurred_at)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [org.realTenantId, action, { sessionId: randomUUID() }, occurredAt],
    );
    return rows[0]!.id;
  };

  beforeAll(async () => {
    db = appDatabase();
    const [user] = await db.identity
      .insert(schema.users)
      .values({ name: 'Owner', email: `rp.${randomUUID()}@example.com`, emailVerified: true })
      .returning({ id: schema.users.id });
    userId = user!.id;
    const ruc = testRuc();
    org = await onboardOrganization(
      db,
      {
        ownerUserId: userId,
        ruc,
        legalName: 'Retención Pruebas S.A.',
        tradeName: null,
        mainAddress: 'Quito',
        requiredAccounting: false,
        branch: { code: '001', name: 'Matriz', address: 'Quito' },
        issuePointCode: '001',
        certificate: {
          file: createTestP12({
            ruc,
            notBefore: new Date('2026-01-01'),
            notAfter: new Date('2030-12-31'),
          }),
          password: 'secret',
        },
        logo: null,
      },
      { keyCipher: createKeyCipher('c6'.repeat(32)), clock },
    );
  });

  afterAll(() => db.close());

  it('keeps the audit function equal to the actions it is generated from', async () => {
    const source = async (name: string) =>
      (await sql<{ prosrc: string }>(`SELECT prosrc FROM pg_proc WHERE proname = $1`, [name]))
        .rows[0]!.prosrc;
    expect(await source('app_prune_audit_events')).toContain(
      schema.auditPruneFunctionBody(RETENTION.auditYears),
    );
    expect(await source('app_prune_notifications')).toContain(
      `interval '${RETENTION.notificationDays} days'`,
    );
  });

  it('deletes notifications only through the function, in system context, past 180 days', async () => {
    const old = new Date(Date.now() - 400 * 86_400_000).toISOString();
    await expect(
      db.withTenant({ tenantId: org.realTenantId }, ({ executeSql }) =>
        executeSql('SELECT app_prune_notifications($1, 10)', [old]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    // A cutoff inside the period is refused, whatever the caller's clock says.
    const recent = new Date(Date.now() - 10 * 86_400_000).toISOString();
    await expect(sql('SELECT app_prune_notifications($1, 10)', [recent])).rejects.toMatchObject({
      code: '42501',
    });
    await expect(sql('DELETE FROM notifications WHERE false')).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('deletes notifications and their receipts past 180 days, and is safe to run again', async () => {
    // 180 days back from the 10th of November is the 14th of May.
    const gone = [
      await notification('2026-05-01T10:00:00Z'),
      await notification('2026-05-13T10:00:00Z'),
    ];
    const kept = [
      await notification('2026-05-15T10:00:00Z'),
      await notification('2026-11-01T10:00:00Z'),
    ];
    const platformGone = await platformNotification('2026-04-01T10:00:00Z');
    const platformKept = await platformNotification('2026-10-01T10:00:00Z');

    const run = () => pruneNotifications({ db, clock, logger: testLogger() });
    expect(await run()).toBeGreaterThanOrEqual(3);
    expect(await ids('notifications', [...gone, ...kept])).toEqual([...kept].sort());
    expect(await ids('receipts', [...gone, ...kept])).toEqual([...kept].sort());
    expect(await ids('platform', [platformGone, platformKept])).toEqual([platformKept]);
    expect(await ids('platformReceipts', [platformGone, platformKept])).toEqual([platformKept]);
    expect(await run()).toBe(0);
  });

  it('deletes account activity after 2 years and operations after 7', async () => {
    // From the 10th of November 2026: account events before 10 Nov 2024, operations before 2019.
    const accountGone = await audit('session.started', '2024-11-01T10:00:00Z');
    const accountKept = await audit('session.started', '2024-12-01T10:00:00Z');
    const operationsGone = await audit('stock.adjusted', '2019-11-01T10:00:00Z');
    const operationsKept = await audit('stock.adjusted', '2024-11-01T10:00:00Z');

    // A cutoff inside a category's period is refused.
    const recent = new Date(Date.now() - 400 * 86_400_000).toISOString();
    await expect(
      sql(`SELECT app_prune_audit_events('ACCOUNT', $1, 10)`, [recent]),
    ).rejects.toMatchObject({ code: '42501' });
    const sixYears = new Date(Date.now() - 6 * 366 * 86_400_000).toISOString();
    await expect(
      sql(`SELECT app_prune_audit_events('OPERATIONS', $1, 10)`, [sixYears]),
    ).rejects.toMatchObject({ code: '42501' });

    expect(await pruneAuditEvents({ db, clock, logger: testLogger() })).toBeGreaterThanOrEqual(2);
    expect(await ids('audit', [accountGone, accountKept, operationsGone, operationsKept])).toEqual(
      [accountKept, operationsKept].sort(),
    );
  });
});
