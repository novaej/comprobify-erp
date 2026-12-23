import { createHmac, randomUUID } from 'node:crypto';
import {
  createKeyCipher,
  documentEmailDelivery,
  fixedClock,
  onboardOrganization,
  recordMailgunEvent,
  withEmailLog,
  type CreatedOrganization,
  type EmailMessage,
} from '@comprobify/core';
import { createTestP12, testRuc } from '@comprobify/core/testing';
import { schema, type Database } from '@comprobify/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appDatabase, testLogger } from './helpers';

// ADR-066: Mailgun's delivery events, signed, onto the email log row the message named.
describe('Mailgun webhook', () => {
  const KEY = 'key-integration-0123456789';
  const clock = fixedClock('2026-12-23T15:00:00Z');
  let db: Database;
  let org: CreatedOrganization;
  let other: CreatedOrganization;
  const deps = () => ({ db, clock, logger: testLogger() });

  // An event as Mailgun posts it, signed with `key`.
  const post = (
    variables: Record<string, string>,
    event: string,
    extra: Record<string, unknown> = {},
    key = KEY,
  ) => {
    const timestamp = String(clock.now().getTime() / 1000);
    const token = randomUUID().replaceAll('-', '');
    return {
      signature: {
        timestamp,
        token,
        signature: createHmac('sha256', key)
          .update(timestamp + token)
          .digest('hex'),
      },
      'event-data': {
        event,
        timestamp: clock.now().getTime() / 1000,
        recipient: 'buyer@example.com',
        'user-variables': variables,
        ...extra,
      },
    };
  };

  // Sends one email for the company through the log, and returns the variables Mailgun echoes.
  const sendOne = async (tenantId: string, documentId?: string) => {
    let variables: Record<string, string> = {};
    const message: EmailMessage = {
      to: 'buyer@example.com',
      subject: 'Factura',
      text: 'Factura',
      html: '<p>Factura</p>',
      log: { tenantId, kind: 'documentCopy', ...(documentId ? { documentId } : {}) },
    };
    await withEmailLog(
      {
        send: (sent) => {
          variables = sent.variables ?? {};
          return Promise.resolve('sent');
        },
      },
      db,
      testLogger(),
    ).send(message);
    return variables;
  };
  const statusOf = async (id: string) =>
    (
      await db.withSystem('test: read a delivery', ({ executeSql }) =>
        executeSql<{ delivery_status: string | null }>(
          'SELECT delivery_status FROM email_log WHERE id = $1',
          [id],
        ),
      )
    ).rows[0]?.delivery_status;

  const onboard = async (name: string) => {
    const [user] = await db.identity
      .insert(schema.users)
      .values({ name: 'Owner', email: `wh.${randomUUID()}@example.com`, emailVerified: true })
      .returning({ id: schema.users.id });
    const ruc = testRuc();
    return onboardOrganization(
      db,
      {
        ownerUserId: user!.id,
        ruc,
        legalName: name,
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
  };

  beforeAll(async () => {
    db = appDatabase();
    org = await onboard('Webhook Pruebas S.A.');
    other = await onboard('Otra Webhook S.A.');
  });

  afterAll(() => db.close());

  it('records delivery on the row the message named, and a complaint after it', async () => {
    const variables = await sendOne(org.realTenantId);
    expect(variables['tenant-id']).toBe(org.realTenantId);
    const id = variables['email-id']!;
    expect(await recordMailgunEvent(deps(), KEY, post(variables, 'delivered'))).toBe('APPLIED');
    expect(await statusOf(id)).toBe('DELIVERED');
    // Mailgun's retry of the same event changes nothing.
    expect(await recordMailgunEvent(deps(), KEY, post(variables, 'delivered'))).toBe('IGNORED');
    expect(await recordMailgunEvent(deps(), KEY, post(variables, 'complained'))).toBe('APPLIED');
    expect(await statusOf(id)).toBe('COMPLAINED');
    // Late and out of order: a delivery never undoes the complaint.
    expect(await recordMailgunEvent(deps(), KEY, post(variables, 'delivered'))).toBe('IGNORED');
    expect(await statusOf(id)).toBe('COMPLAINED');
  });

  it('records a permanent failure as a bounce, and waits out a temporary one', async () => {
    const variables = await sendOne(org.realTenantId);
    const id = variables['email-id']!;
    expect(
      await recordMailgunEvent(deps(), KEY, post(variables, 'failed', { severity: 'temporary' })),
    ).toBe('IGNORED');
    expect(await statusOf(id)).toBeNull();
    expect(
      await recordMailgunEvent(deps(), KEY, post(variables, 'failed', { severity: 'permanent' })),
    ).toBe('APPLIED');
    expect(await statusOf(id)).toBe('BOUNCED');
    expect(await recordMailgunEvent(deps(), KEY, post(variables, 'delivered'))).toBe('IGNORED');
    expect(await statusOf(id)).toBe('BOUNCED');
  });

  it('refuses a bad signature or shape, and ignores what isn’t a company’s email', async () => {
    const variables = await sendOne(org.realTenantId);
    const id = variables['email-id']!;
    expect(
      await recordMailgunEvent(deps(), KEY, post(variables, 'delivered', {}, 'another-key-1234')),
    ).toBe('REFUSED');
    expect(await recordMailgunEvent(deps(), KEY, { hello: 'world' })).toBe('INVALID');
    expect(await recordMailgunEvent(deps(), KEY, post({}, 'delivered'))).toBe('IGNORED');
    expect(await recordMailgunEvent(deps(), KEY, post(variables, 'opened'))).toBe('IGNORED');
    // Another company's id finds nothing: the update runs under that company's RLS.
    expect(
      await recordMailgunEvent(
        deps(),
        KEY,
        post({ ...variables, 'tenant-id': other.realTenantId }, 'delivered'),
      ),
    ).toBe('IGNORED');
    expect(await statusOf(id)).toBeNull();
  });

  it('tells a document’s page what became of its newest copy', async () => {
    const documentId = randomUUID();
    await sendOne(org.realTenantId, documentId);
    const latest = await sendOne(org.realTenantId, documentId);
    await recordMailgunEvent(deps(), KEY, post(latest, 'delivered'));
    const delivery = await db.withTenant({ tenantId: org.realTenantId }, (tx) =>
      documentEmailDelivery(tx, documentId),
    );
    expect(delivery).toEqual({
      id: latest['email-id'],
      deliveryStatus: 'DELIVERED',
      outcome: 'SENT',
    });
  });
});
