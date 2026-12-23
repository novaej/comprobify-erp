import { randomUUID } from 'node:crypto';
import {
  createKeyCipher,
  emailLogDetail,
  fixedClock,
  listEmailLog,
  onboardOrganization,
  permissionsFor,
  pruneEmailLog,
  resolveActor,
  RETENTION,
  withEmailLog,
  type ActorContext,
  type CreatedOrganization,
  type EmailMessage,
  type EmailProvider,
  type SendResult,
} from '@comprobify/core';
import { createTestP12, testRuc } from '@comprobify/core/testing';
import { schema, type Database } from '@comprobify/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appDatabase, testLogger } from './helpers';

// ADR-065: one row per email sent for a company, readable by its owner and admins only, its
// single-use links masked, its body cleared after 90 days and the row deleted after 2 years.
describe('email log', () => {
  const clock = fixedClock('2026-11-10T15:00:00Z');
  let db: Database;
  let org: CreatedOrganization;
  let other: CreatedOrganization;
  let owner: ActorContext;
  const sql = <T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values: unknown[] = [],
  ) => db.withSystem('test: email log', ({ executeSql }) => executeSql<T>(text, values));

  // A provider that answers as told and remembers what it was handed.
  const fakeProvider = (answer: SendResult | Error) => {
    const handed: EmailMessage[] = [];
    const provider: EmailProvider = {
      send: (message) => {
        handed.push(message);
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      },
    };
    return { provider, handed };
  };
  const message = (tenantId: string, overrides: Partial<EmailMessage> = {}): EmailMessage => ({
    to: 'buyer@example.com',
    subject: `Asunto ${randomUUID()}`,
    text: 'Únete: https://app.example.com/es/invite?token=abc123secret&x=1',
    html: '<a href="https://app.example.com/es/invite?x=1&amp;token=abc123secret">Únete</a>',
    log: { tenantId, kind: 'invitation' },
    ...overrides,
  });

  const onboard = async (name: string) => {
    const [user] = await db.identity
      .insert(schema.users)
      .values({ name: 'Owner', email: `el.${randomUUID()}@example.com`, emailVerified: true })
      .returning({ id: schema.users.id });
    const ruc = testRuc();
    const created = await onboardOrganization(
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
    return { created, userId: user!.id };
  };

  beforeAll(async () => {
    db = appDatabase();
    const first = await onboard('Correos Pruebas S.A.');
    org = first.created;
    owner = await resolveActor(db, { userId: first.userId, tenantId: org.realTenantId, clock });
    other = (await onboard('Otra Empresa S.A.')).created;
  });

  afterAll(() => db.close());

  it('writes one row per attempt, masks single-use links and names the row to the provider', async () => {
    const { provider, handed } = fakeProvider('sent');
    const logged = withEmailLog(provider, db, testLogger());
    const sent = message(org.realTenantId, {
      attachments: [{ filename: 'RIDE 001.pdf', content: Buffer.from('x'), contentType: 'x' }],
      variables: { 'document-id': 'd1' },
    });
    expect(await logged.send(sent)).toBe('sent');

    // The provider gets the real link, and the row's id among the message's variables.
    expect(handed[0]!.text).toContain('token=abc123secret');
    const id = handed[0]!.variables!['email-id']!;
    expect(handed[0]!.variables!['document-id']).toBe('d1');

    const row = await emailLogDetail(owner, db, id);
    expect(row).toMatchObject({
      kind: 'invitation',
      recipient: 'buyer@example.com',
      subject: sent.subject,
      outcome: 'SENT',
      attachments: ['RIDE 001.pdf'],
      error: null,
      deliveryStatus: null,
    });
    expect(row.bodyText).not.toContain('abc123secret');
    expect(row.html).not.toContain('abc123secret');
    expect(row.bodyText).toContain('token=••••••&x=1');
    expect(row.html).toContain('&amp;token=••••••"');
  });

  it('records a failure with the client’s message, and the error still reaches the job', async () => {
    const { provider } = fakeProvider(new Error('Mailgun answered 400'));
    const logged = withEmailLog(provider, db, testLogger());
    const sent = message(org.realTenantId);
    await expect(logged.send(sent)).rejects.toThrow('Mailgun answered 400');
    const page = await listEmailLog(owner, db, { query: sent.subject });
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]!.outcome).toBe('FAILED');
    expect((await emailLogDetail(owner, db, page.rows[0]!.id)).error).toBe('Mailgun answered 400');
  });

  it('leaves the platform’s own emails out, and keeps each company’s to itself', async () => {
    const { provider } = fakeProvider('skipped');
    const logged = withEmailLog(provider, db, testLogger());
    const platform = message(org.realTenantId, { log: undefined });
    await logged.send(platform);
    expect((await listEmailLog(owner, db, { query: platform.subject })).rows).toHaveLength(0);

    const theirs = message(other.realTenantId);
    await logged.send(theirs);
    expect((await listEmailLog(owner, db, { query: theirs.subject })).rows).toHaveLength(0);
    const { rows } = await sql<{ outcome: string }>(
      'SELECT outcome FROM email_log WHERE subject = $1',
      [theirs.subject],
    );
    expect(rows).toEqual([{ outcome: 'SKIPPED' }]);
  });

  it('is read by owners and admins only', async () => {
    for (const role of ['OWNER', 'ADMIN'] as const)
      expect(permissionsFor(role)).toContain('emails.read');
    for (const role of ['SALES', 'PURCHASING', 'ACCOUNTANT', 'VIEWER'] as const)
      expect(permissionsFor(role)).not.toContain('emails.read');
    await expect(
      listEmailLog({ ...owner, permissions: permissionsFor('ACCOUNTANT') }, db),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('filters by kind and outcome, and pages newest first', async () => {
    const { provider } = fakeProvider('logged');
    const logged = withEmailLog(provider, db, testLogger());
    const marker = randomUUID();
    for (let i = 0; i < 3; i++)
      await logged.send(
        message(org.realTenantId, {
          subject: `Pedido ${marker} ${i}`,
          log: { tenantId: org.realTenantId, kind: 'purchaseOrder', purchaseOrderId: randomUUID() },
        }),
      );
    const orders = await listEmailLog(owner, db, { query: marker, group: 'ORDER' });
    expect(orders.rows.map((row) => row.subject)).toEqual([
      `Pedido ${marker} 2`,
      `Pedido ${marker} 1`,
      `Pedido ${marker} 0`,
    ]);
    expect(orders.rows.every((row) => row.outcome === 'LOGGED')).toBe(true);
    expect((await listEmailLog(owner, db, { query: marker, group: 'NOTICE' })).rows).toEqual([]);
    expect((await listEmailLog(owner, db, { query: marker, outcome: 'SENT' })).rows).toEqual([]);
  });

  it('lets a row only lose its body or gain a delivery status', async () => {
    const { rows } = await sql<{ id: string }>(
      `INSERT INTO email_log (tenant_id, kind, recipient, subject, html, body_text, outcome)
       VALUES ($1, 'invitation', 'a@example.com', 'Hola', '<p>x</p>', 'x', 'SENT') RETURNING id`,
      [org.realTenantId],
    );
    const id = rows[0]!.id;
    await expect(
      sql(`UPDATE email_log SET subject = 'Otro' WHERE id = $1`, [id]),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      sql(`UPDATE email_log SET html = '<p>y</p>' WHERE id = $1`, [id]),
    ).rejects.toMatchObject({ code: '42501' });
    await sql(
      `UPDATE email_log SET delivery_status = 'DELIVERED', delivery_at = now() WHERE id = $1`,
      [id],
    );
    await sql(`UPDATE email_log SET html = NULL, body_text = NULL WHERE id = $1`, [id]);
    await expect(sql('DELETE FROM email_log WHERE id = $1', [id])).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('clears bodies after 90 days and deletes rows after 2 years, only through its function', async () => {
    const row = async (createdAt: string) =>
      (
        await sql<{ id: string }>(
          `INSERT INTO email_log (tenant_id, kind, recipient, subject, html, body_text, outcome, created_at)
           VALUES ($1, 'documentCopy', 'b@example.com', 'Factura', '<p>x</p>', 'x', 'SENT', $2)
           RETURNING id`,
          [org.realTenantId, createdAt],
        )
      ).rows[0]!.id;
    // From the 10th of November 2026: bodies before the 12th of August, rows before 10 Nov 2024.
    const deleted = await row('2024-11-01T10:00:00Z');
    const cleared = await row('2026-08-01T10:00:00Z');
    const whole = await row('2026-08-20T10:00:00Z');

    const old = new Date(Date.now() - 3 * 366 * 86_400_000).toISOString();
    await expect(
      db.withTenant({ tenantId: org.realTenantId }, ({ executeSql }) =>
        executeSql('SELECT app_prune_email_log($1, 10)', [old]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    const recent = new Date(Date.now() - 400 * 86_400_000).toISOString();
    await expect(sql('SELECT app_prune_email_log($1, 10)', [recent])).rejects.toMatchObject({
      code: '42501',
    });

    const run = () => pruneEmailLog({ db, clock, logger: testLogger() });
    const first = await run();
    expect(first.cleared).toBeGreaterThanOrEqual(1);
    expect(first.deleted).toBeGreaterThanOrEqual(1);
    const { rows } = await sql<{ id: string; html: string | null; body_text: string | null }>(
      'SELECT id, html, body_text FROM email_log WHERE id = ANY($1) ORDER BY created_at',
      [[deleted, cleared, whole]],
    );
    expect(rows).toEqual([
      { id: cleared, html: null, body_text: null },
      { id: whole, html: '<p>x</p>', body_text: 'x' },
    ]);
    expect(await run()).toEqual({ cleared: 0, deleted: 0 });
  });

  it('keeps the function’s period equal to the one in code', async () => {
    const { rows } = await sql<{ prosrc: string }>(
      `SELECT prosrc FROM pg_proc WHERE proname = 'app_prune_email_log'`,
    );
    expect(rows[0]!.prosrc).toContain(`interval '${RETENTION.emailLogYears} years'`);
  });
});
