import { createHmac, randomUUID } from 'node:crypto';
import {
  checkAuthorization,
  companySettings,
  createClient,
  createInvoice,
  createJobs,
  createKeyCipher,
  createMockSri,
  createSriClient,
  createWebhookEndpoint,
  deliverWebhook,
  emitWebhookEvent,
  getWebhookEndpoint,
  listWebhookDeliveries,
  onboardOrganization,
  pruneWebhooks,
  recordMailgunEventWithWebhooks,
  removeWebhookEndpoint,
  resendWebhookDelivery,
  resolveActor,
  rotateWebhookSecret,
  sendDocument,
  sendTestWebhook,
  setWebhookEndpointActive,
  systemClock,
  verifyWebhook,
  voidDocument,
  WEBHOOK_DELIVERIES_PAGE_SIZE,
  WEBHOOK_MAX_ATTEMPTS,
  type ActorContext,
  type Clock,
  type CreatedOrganization,
  type IssueDeps,
  type Jobs,
  type WebhookClient,
  type WebhookRequest,
  type WebhookResult,
} from '@comprobify/core';
import { createTestP12, testRuc } from '@comprobify/core/testing';
import { schema, type Database } from '@comprobify/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appDatabase, appUrl, asOwner, testLogger } from './helpers';

// ADR-069: events written with the change that caused them, signed with Standard Webhooks,
// retried on the calendar, and an endpoint that fails for three days switched off.
describe('webhook delivery', () => {
  let current = new Date('2026-12-24T15:00:00Z');
  const clock: Clock = { now: () => current };
  const keyCipher = createKeyCipher('c7'.repeat(32));
  let db: Database;
  let jobs: Jobs;
  let org: CreatedOrganization;
  let plain: CreatedOrganization;
  let ownerUserId: string;
  let owner: ActorContext;
  const sql = <T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values: unknown[] = [],
  ) => db.withSystem('test: webhook delivery', ({ executeSql }) => executeSql<T>(text, values));

  // What the fake receiver was sent, and what it answers next.
  let sent: WebhookRequest[] = [];
  let answer: WebhookResult['outcome'] = 'DELIVERED';
  const client: WebhookClient = {
    send: (request) => {
      sent.push(request);
      return Promise.resolve({
        outcome: answer,
        httpStatus: answer === 'DELIVERED' ? 200 : answer === 'HTTP_ERROR' ? 500 : null,
        durationMs: 12,
      });
    },
  };
  const deps = () => ({ db, jobs, client, keyCipher, clock, logger: testLogger() });
  const deliver = (deliveryId: string, tenantId = org.twinTenantId) =>
    deliverWebhook(deps(), { tenantId, deliveryId });

  const grant = (tenantId: string, key: string, kind = 'BOOLEAN', value: number | null = null) =>
    sql(
      `INSERT INTO tenant_feature_overrides
         (tenant_id, feature_key, feature_kind, effect, limit_value, reason, created_by)
       VALUES ($1, $2, $3, $4, $5, 'test', $6)`,
      [tenantId, key, kind, kind === 'BOOLEAN' ? 'GRANT' : 'LIMIT', value, ownerUserId],
    );

  const onboard = (name: string) => {
    const ruc = testRuc();
    return onboardOrganization(
      db,
      {
        ownerUserId,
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
            notAfter: new Date('2027-12-31'),
          }),
          password: 'secret',
        },
        logo: null,
      },
      { keyCipher, clock },
    );
  };

  const endpoint = async (events: string[] = ['document.authorized', 'document.voided']) => {
    const made = await createWebhookEndpoint(
      owner,
      db,
      { url: `https://erp.example.com/${randomUUID()}`, events: events as ['document.authorized'] },
      { keyCipher },
    );
    return made;
  };

  const deliveries = async (endpointId: string) =>
    (
      await sql<{
        id: string;
        status: string;
        attempts: number;
        next_attempt_at: Date | null;
        type: string;
      }>(
        `SELECT d.id, d.status, d.attempts, d.next_attempt_at, e.type
         FROM webhook_deliveries d JOIN webhook_events e ON e.id = d.event_id
         WHERE d.endpoint_id = $1 ORDER BY d.id`,
        [endpointId],
      )
    ).rows;

  // A real invoice, signed and sent to the mock SRI, so the events come from the handlers.
  const authorized = async (
    sri: ReturnType<typeof createSriClient>,
    buyer: string | null = null,
  ) => {
    const issueDeps: IssueDeps = {
      jobs,
      keyCipher,
      appEnv: 'local',
      providerRuc: null,
      consumerFinalMaxAmount: '50.00',
    };
    const point = (await companySettings(owner, db)).branches[0]!.issuePoints[0]!.id;
    const document = await createInvoice(
      owner,
      db,
      {
        issuePointId: point,
        clientId: buyer,
        lines: [{ code: 'P-1', name: 'Café', quantity: '1', unitPrice: '10', ivaRateCode: '4' }],
        payments: [{ method: '01', amount: '11.50' }],
      },
      issueDeps,
    );
    const sending = { db, sri, jobs, clock, logger: testLogger() };
    const ref = { tenantId: org.twinTenantId, documentId: document.id };
    await sendDocument(sending, ref);
    await checkAuthorization(sending, ref);
    return document;
  };

  const emit = (tenantId = org.twinTenantId, type: 'batch.completed' = 'batch.completed') =>
    db.withTenant({ tenantId }, (tx) =>
      emitWebhookEvent(jobs, tx, { tenantId, type, data: { id: randomUUID() }, now: clock.now() }),
    );

  beforeAll(async () => {
    db = appDatabase();
    jobs = createJobs({ connectionString: appUrl, role: 'web', logger: testLogger() });
    await jobs.start();
    const [user] = await db.identity
      .insert(schema.users)
      .values({ name: 'Ana Dueña', email: `wd.${randomUUID()}@example.com`, emailVerified: true })
      .returning({ id: schema.users.id });
    ownerUserId = user!.id;
    org = await onboard('Webhooks Envío S.A.');
    plain = await onboard('Sin Webhooks S.A.');
    await grant(org.twinTenantId, 'WEBHOOKS');
    await grant(org.twinTenantId, 'DOCUMENT_VOID');
    await grant(org.twinTenantId, 'WEBHOOK_ENDPOINTS_MAX', 'LIMIT', null);
    owner = await resolveActor(db, { userId: ownerUserId, tenantId: org.twinTenantId, clock });
  });

  beforeEach(() => {
    sent = [];
    answer = 'DELIVERED';
    current = new Date('2026-12-24T15:00:00Z');
  });

  afterAll(async () => {
    await jobs.stop();
    await db.close();
  });

  it('sends an authorization, signed, as the summary of the document', async () => {
    const { id: endpointId, secret } = await endpoint(['document.authorized']);
    const document = await authorized(
      createSriClient({ transport: createMockSri({ now: () => clock.now() }).transport }),
    );

    const [delivery] = await deliveries(endpointId);
    expect(delivery).toMatchObject({ type: 'document.authorized', status: 'PENDING' });
    // Its first try was queued with the change.
    const queued = await sql(
      `SELECT 1 FROM pgboss.job WHERE name = 'webhooks.deliver' AND data->>'deliveryId' = $1`,
      [delivery!.id],
    );
    expect(queued.rows).toHaveLength(1);

    await deliver(delivery!.id);
    expect(sent).toHaveLength(1);
    const [request] = sent;
    expect(request!.url).toMatch(/^https:\/\/erp\.example\.com\//);
    expect(verifyWebhook(secret, request!.headers, request!.body, clock.now())).toBe(true);
    // Another secret, or a replay ten minutes later, doesn't verify.
    expect(
      verifyWebhook(`whsec_${'A'.repeat(43)}=`, request!.headers, request!.body, clock.now()),
    ).toBe(false);
    expect(
      verifyWebhook(secret, request!.headers, request!.body, new Date(current.getTime() + 600_000)),
    ).toBe(false);
    const body = JSON.parse(request!.body) as Record<string, unknown>;
    expect(body).toMatchObject({
      type: 'document.authorized',
      id: request!.headers['webhook-id'],
      data: {
        id: document.id,
        type: '01',
        accessKey: document.accessKey,
        status: 'AUTHORIZED',
        total: '11.50',
      },
    });
    expect((await deliveries(endpointId))[0]).toMatchObject({ status: 'DELIVERED', attempts: 1 });
    // Delivered is final: a duplicate job sends nothing.
    await deliver(delivery!.id);
    expect(sent).toHaveLength(1);
  });

  it('writes nothing without a subscribed active endpoint, or without the plan', async () => {
    const { id } = await endpoint(['document.voided']);
    expect(await emit()).toBeNull();
    expect(await deliveries(id)).toEqual([]);
    // A company whose plan has no webhooks never gets an event, whatever its rows say.
    await sql(
      `INSERT INTO webhook_endpoints (tenant_id, url, events, secret, created_by)
       VALUES ($1, 'https://erp.example.com/x', ARRAY['batch.completed'], 'v2:x:x:x:x', $2)`,
      [plain.twinTenantId, ownerUserId],
    );
    expect(await emit(plain.twinTenantId)).toBeNull();
  });

  it('retries on the calendar, then fails, and a resend starts again', async () => {
    const { id } = await endpoint(['batch.completed']);
    await emit();
    const [delivery] = await deliveries(id);
    answer = 'HTTP_ERROR';
    await deliver(delivery!.id);
    expect((await deliveries(id))[0]).toMatchObject({
      status: 'PENDING',
      attempts: 1,
      next_attempt_at: new Date(current.getTime() + 60_000),
    });
    const later = await sql<{ start_after: Date }>(
      `SELECT start_after FROM pgboss.job WHERE name = 'webhooks.deliver'
       AND data->>'deliveryId' = $1 ORDER BY created_on DESC LIMIT 1`,
      [delivery!.id],
    );
    expect(later.rows[0]!.start_after).toEqual(new Date(current.getTime() + 60_000));

    for (let attempt = 2; attempt <= WEBHOOK_MAX_ATTEMPTS; attempt++) await deliver(delivery!.id);
    expect((await deliveries(id))[0]).toMatchObject({
      status: 'FAILED',
      attempts: WEBHOOK_MAX_ATTEMPTS,
      next_attempt_at: null,
    });
    const tries = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM webhook_attempts WHERE delivery_id = $1`,
      [delivery!.id],
    );
    expect(tries.rows[0]!.n).toBe(WEBHOOK_MAX_ATTEMPTS);

    answer = 'DELIVERED';
    const { deliveryId } = await resendWebhookDelivery(owner, db, jobs, { id: delivery!.id });
    await deliver(deliveryId);
    // The same event, the same id: a receiver that had it drops the copy.
    expect(sent.at(-1)!.headers['webhook-id']).toBe(sent[0]!.headers['webhook-id']);
    expect((await deliveries(id)).map((row) => row.status)).toEqual(['FAILED', 'DELIVERED']);
  });

  it('switches off an endpoint after three days of failures, and tells the company', async () => {
    const { id } = await endpoint(['batch.completed']);
    answer = 'TIMEOUT';
    await emit();
    await deliver((await deliveries(id))[0]!.id);
    current = new Date(current.getTime() + 3 * 86_400_000 + 1000);
    await emit();
    await deliver((await deliveries(id))[1]!.id);
    const [row] = (
      await sql<{ active: boolean; disabled_reason: string }>(
        'SELECT active, disabled_reason FROM webhook_endpoints WHERE id = $1',
        [id],
      )
    ).rows;
    expect(row).toEqual({ active: false, disabled_reason: 'FAILING' });
    const told = await sql(
      `SELECT 1 FROM pgboss.job WHERE name = 'notifications.send'
       AND data->>'tenantId' = $1 AND data->>'type' = 'WEBHOOK_DISABLED'`,
      [org.twinTenantId],
    );
    expect(told.rows.length).toBeGreaterThan(0);
    const logged = await sql<{ actor_user_id: string | null; details: unknown }>(
      `SELECT actor_user_id, details FROM audit_events WHERE tenant_id = $1
       AND action = 'webhook_endpoint.disabled' ORDER BY id DESC LIMIT 1`,
      [org.twinTenantId],
    );
    expect(logged.rows[0]).toMatchObject({ actor_user_id: null, details: { reason: 'FAILING' } });
    // What still waited, both deliveries' next tries, is dropped with it.
    expect((await deliveries(id)).map((row) => [row.status, row.next_attempt_at])).toEqual([
      ['CANCELLED', null],
      ['CANCELLED', null],
    ]);

    // Switched off, it is sent nothing new.
    await emit();
    expect(await deliveries(id)).toHaveLength(2);
  });

  it('drops what waits when an endpoint is switched off or removed, at once', async () => {
    const { id } = await endpoint(['batch.completed']);
    await emit();
    await setWebhookEndpointActive(owner, db, { id, active: false });
    expect((await deliveries(id))[0]).toMatchObject({ status: 'CANCELLED', attempts: 0 });
    // The queued job still runs, finds nothing pending, and sends nothing.
    await deliver((await deliveries(id))[0]!.id);
    expect(sent).toEqual([]);
    await expect(sendTestWebhook(owner, db, jobs, { id })).rejects.toMatchObject({
      code: 'WEBHOOK_ENDPOINT_INACTIVE',
    });
    // Back on, the cancelled one stays cancelled: a resend is how it goes.
    await setWebhookEndpointActive(owner, db, { id, active: true });
    expect((await deliveries(id))[0]).toMatchObject({ status: 'CANCELLED' });

    // Removed between tries: the next one is dropped with it.
    answer = 'TIMEOUT';
    await emit();
    await deliver((await deliveries(id))[1]!.id);
    expect((await deliveries(id))[1]).toMatchObject({ status: 'PENDING', attempts: 1 });
    await removeWebhookEndpoint(owner, db, { id });
    expect((await deliveries(id))[1]).toMatchObject({ status: 'CANCELLED', next_attempt_at: null });
    await deliver((await deliveries(id))[1]!.id);
    expect(sent).toHaveLength(1);
  });

  it('signs with both secrets for 24 hours after a rotation, and sends a test event', async () => {
    const { id, secret: old } = await endpoint(['batch.completed']);
    const { secret } = await rotateWebhookSecret(owner, db, { id }, { keyCipher });
    await sendTestWebhook(owner, db, jobs, { id });
    const [delivery] = await deliveries(id);
    expect(delivery!.type).toBe('webhook.test');
    await deliver(delivery!.id);
    const [request] = sent;
    expect(request!.headers['webhook-signature']!.split(' ')).toHaveLength(2);
    expect(verifyWebhook(old, request!.headers, request!.body, clock.now())).toBe(true);
    expect(verifyWebhook(secret, request!.headers, request!.body, clock.now())).toBe(true);

    current = new Date(current.getTime() + 25 * 3_600_000);
    await sendTestWebhook(owner, db, jobs, { id });
    await deliver((await deliveries(id))[1]!.id);
    expect(sent[1]!.headers['webhook-signature']!.split(' ')).toHaveLength(1);
    expect(verifyWebhook(old, sent[1]!.headers, sent[1]!.body, clock.now())).toBe(false);
  });

  it('sends a void, and the buyer’s copy delivered as Mailgun reports it', async () => {
    const { id } = await endpoint(['document.voided', 'document.email_delivered']);
    const buyer = await createClient(owner, db, {
      idType: '05',
      identification: '1710034065',
      name: 'María López',
    });
    const document = await authorized(
      createSriClient({ transport: createMockSri({ now: () => clock.now() }).transport }),
      buyer.id,
    );
    // A mock that never saw the key answers as SRI does once it was voided on its portal.
    const voided = createSriClient({
      transport: createMockSri({ now: () => clock.now(), unknownKeys: 'VOIDED' }).transport,
    });
    await voidDocument(owner, db, document.id, {}, { sri: voided, jobs });

    const emailId = randomUUID();
    await sql(
      `INSERT INTO email_log (id, tenant_id, kind, recipient, subject, outcome, document_id)
       VALUES ($1, $2, 'documentCopy', 'buyer@example.com', 'Factura', 'SENT', $3)`,
      [emailId, org.twinTenantId, document.id],
    );
    const key = 'mailgun-signing-key-for-tests';
    const timestamp = String(Math.floor(systemClock.now().getTime() / 1000));
    const token = randomUUID();
    const outcome = await recordMailgunEventWithWebhooks(
      { db, jobs, clock, logger: testLogger() },
      key,
      {
        signature: {
          timestamp,
          token,
          signature: createHmac('sha256', key)
            .update(timestamp + token)
            .digest('hex'),
        },
        'event-data': {
          event: 'delivered',
          timestamp: Number(timestamp),
          'user-variables': { 'email-id': emailId, 'tenant-id': org.twinTenantId },
        },
      },
    );
    expect(outcome).toBe('APPLIED');
    expect((await deliveries(id)).map((row) => row.type)).toEqual([
      'document.voided',
      'document.email_delivered',
    ]);
  });

  it("lists an endpoint's deliveries newest first, a page at a time, and nothing of another company", async () => {
    const { id } = await endpoint(['batch.completed']);
    for (let i = 0; i <= WEBHOOK_DELIVERIES_PAGE_SIZE; i++) await emit();
    const first = await listWebhookDeliveries(owner, db, { endpointId: id });
    expect(first.rows).toHaveLength(WEBHOOK_DELIVERIES_PAGE_SIZE);
    expect(first.rows[0]).toMatchObject({
      eventType: 'batch.completed',
      status: 'PENDING',
      attempts: 0,
    });
    const ids = (await deliveries(id)).map((row) => row.id);
    expect(first.rows[0]!.id).toBe(ids.at(-1));
    const second = await listWebhookDeliveries(owner, db, { endpointId: id, after: first.next! });
    expect(second.rows.map((row) => row.id)).toEqual([ids[0]]);
    expect(second.next).toBeNull();

    expect(await getWebhookEndpoint(owner, db, { id })).toMatchObject({ id, active: true });
    // Another company's endpoint, or no uuid at all, is just not found.
    const [theirs] = (
      await sql<{ id: string }>(
        `INSERT INTO webhook_endpoints (tenant_id, url, events, secret, created_by)
         VALUES ($1, 'https://erp.example.com/y', ARRAY['batch.completed'], 'v2:x:x:x:x', $2)
         RETURNING id`,
        [plain.twinTenantId, ownerUserId],
      )
    ).rows;
    for (const other of [theirs!.id, 'not-a-uuid'])
      await expect(getWebhookEndpoint(owner, db, { id: other })).rejects.toMatchObject({
        code: 'WEBHOOK_ENDPOINT_NOT_FOUND',
      });
    expect((await listWebhookDeliveries(owner, db, { endpointId: theirs!.id })).rows).toEqual([]);
  });

  it('prunes events past 30 days with their deliveries and tries, and nothing newer', async () => {
    const { id } = await endpoint(['batch.completed']);
    await emit();
    await deliver((await deliveries(id))[0]!.id);
    await emit();
    const [old] = await deliveries(id);
    // An event is never edited by the app, so the owner backdates it.
    await asOwner(async (client) => {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.rls_system', 'on', true)`);
      await client.query(
        `UPDATE webhook_events SET created_at = now() - interval '31 days'
         WHERE id = (SELECT event_id FROM webhook_deliveries WHERE id = $1)`,
        [old!.id],
      );
      await client.query('COMMIT');
    });
    await expect(
      sql(`SELECT app_prune_webhooks(now() - interval '29 days', 10)`),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await pruneWebhooks({ db, clock: systemClock, logger: testLogger() })).toBeGreaterThan(
      0,
    );
    expect((await deliveries(id)).map((row) => row.id)).not.toContain(old!.id);
    expect(await deliveries(id)).toHaveLength(1);
  });
});
