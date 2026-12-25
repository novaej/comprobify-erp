import { createHash, randomUUID } from 'node:crypto';
import {
  apiCatalog,
  apiCreateCreditNote,
  apiCreateGuide,
  apiCreateInvoice,
  apiDocumentFile,
  apiMe,
  apiResendDocument,
  apiVoidDocument,
  authenticateApiKey,
  checkAuthorization,
  companySettings,
  createApiKey,
  createJobs,
  createKeyCipher,
  createMockSri,
  createSriClient,
  fixedClock,
  getClient,
  idempotencyKeyOf,
  listAuditEvents,
  onboardOrganization,
  pruneApiIdempotency,
  resolveActor,
  sendDocument,
  setIssuePointDocumentType,
  withIdempotency,
  type ActorContext,
  type ApiKeyScope,
  type CreatedOrganization,
  type IssueDeps,
  type Jobs,
  type SendingDeps,
} from '@comprobify/core';
import { createTestP12, testRuc } from '@comprobify/core/testing';
import { schema, type Database } from '@comprobify/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appDatabase, appUrl, testLogger } from './helpers';

// ADR-067: issuing through the API. The same functions the forms call, reached with what another
// system knows (the buyer's data, the point's code), idempotent, and logged as the key.
describe('issuing through the API', () => {
  const clock = fixedClock('2026-12-24T15:00:00Z');
  const keyCipher = createKeyCipher('d4'.repeat(32));
  let db: Database;
  let jobs: Jobs;
  let sending: SendingDeps;
  let issueDeps: IssueDeps;
  let org: CreatedOrganization;
  let other: CreatedOrganization;
  let ownerUserId: string;
  let owner: ActorContext;
  const sql = <T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values: unknown[] = [],
  ) =>
    db.withSystem('test: issuing through the API', ({ executeSql }) => executeSql<T>(text, values));

  const grant = (tenantId: string, key: string, kind = 'BOOLEAN', value: number | null = null) =>
    sql(
      `INSERT INTO tenant_feature_overrides
         (tenant_id, feature_key, feature_kind, effect, limit_value, reason, created_by)
       VALUES ($1, $2, $3, $4, $5, 'test', $6)`,
      [tenantId, key, kind, kind === 'BOOLEAN' ? 'GRANT' : 'LIMIT', value, ownerUserId],
    );

  const onboard = async (name: string, userId: string) => {
    const ruc = testRuc();
    return onboardOrganization(
      db,
      {
        ownerUserId: userId,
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

  const keyActor = async (name: string, scopes: ApiKeyScope[]) => {
    const { key } = await createApiKey(owner, db, { name, scopes });
    return (await authenticateApiKey(db, key, clock))!;
  };
  const issuer = () =>
    keyActor(`ERP ${randomUUID().slice(0, 6)}`, [
      'documents.read',
      'documents.issue',
      'documents.void',
      'clients.read',
      'clients.manage',
      'catalog.read',
    ]);
  const invoice = (buyer?: Record<string, unknown>) => ({
    ...(buyer ? { buyer } : {}),
    lines: [{ code: 'P-1', name: 'Café', quantity: '2', unitPrice: '10', ivaRateCode: '4' }],
    payments: [{ method: '20', amount: '23.00' }],
    externalReference: 'PED-1001',
  });
  const authorize = async (documentId: string) => {
    const ref = { tenantId: org.twinTenantId, documentId };
    await sendDocument(sending, ref);
    await checkAuthorization(sending, ref);
  };

  beforeAll(async () => {
    db = appDatabase();
    jobs = createJobs({ connectionString: appUrl, role: 'web', logger: testLogger() });
    await jobs.start();
    const mock = createMockSri({ now: () => clock.now() });
    sending = {
      db,
      sri: createSriClient({ transport: mock.transport }),
      jobs,
      clock,
      logger: testLogger(),
    };
    issueDeps = {
      jobs,
      keyCipher,
      appEnv: 'local',
      providerRuc: null,
      consumerFinalMaxAmount: '50.00',
    };
    const [user] = await db.identity
      .insert(schema.users)
      .values({ name: 'Ana Dueña', email: `ai.${randomUUID()}@example.com`, emailVerified: true })
      .returning({ id: schema.users.id });
    ownerUserId = user!.id;
    org = await onboard('API Emisión S.A.', ownerUserId);
    other = await onboard('Otra Emisión S.A.', ownerUserId);
    for (const key of ['API_KEYS', 'API_ACCESS', 'DOC_TYPE_04', 'DOC_TYPE_06'])
      await grant(org.twinTenantId, key);
    await grant(org.twinTenantId, 'API_KEYS_MAX', 'LIMIT', null);
    owner = await resolveActor(db, { userId: ownerUserId, tenantId: org.twinTenantId, clock });
    const point = (await companySettings(owner, db)).branches[0]!.issuePoints[0]!.id;
    for (const documentType of ['04', '06'])
      await setIssuePointDocumentType(owner, db, {
        issuePointId: point,
        documentType,
        enabled: true,
      });
  });

  afterAll(async () => {
    await jobs.stop();
    await db.close();
  });

  it('issues an invoice from the buyer’s data, making the client, on the key’s only issue point', async () => {
    const ctx = await issuer();
    const { document, created } = await apiCreateInvoice(
      ctx,
      db,
      invoice({
        idType: '05',
        identification: '1710034065',
        name: 'María López',
        emails: ['maria@example.com'],
      }),
      null,
      issueDeps,
    );
    expect(created).toBe(true);
    expect(document).toMatchObject({
      type: '01',
      status: 'SIGNED',
      issuePoint: '001-001',
      total: '23.00',
      externalReference: 'PED-1001',
      buyer: { identification: '1710034065', name: 'María López', email: 'maria@example.com' },
    });
    // Queued for SRI in the same transaction.
    const { rows } = await sql(
      `SELECT 1 FROM pgboss.job WHERE name = 'sri.send' AND data->>'documentId' = $1`,
      [document.id],
    );
    expect(rows).toHaveLength(1);
  });

  it('finds the buyer’s client by identification and keeps it current', async () => {
    const ctx = await issuer();
    const buyer = { idType: '04', identification: '1790012345001', name: 'Comercial Andes' };
    const first = await apiCreateInvoice(ctx, db, invoice(buyer), null, issueDeps);
    const renamed = await apiCreateInvoice(
      ctx,
      db,
      invoice({ ...buyer, name: 'Comercial Andes Cía. Ltda.', emails: ['pagos@andes.ec'] }),
      null,
      issueDeps,
    );
    const { rows } = await sql<{ id: string }>(
      `SELECT id FROM clients WHERE tenant_id = $1 AND identification = '1790012345001'`,
      [org.twinTenantId],
    );
    expect(rows).toHaveLength(1);
    expect(await getClient(owner, db, rows[0]!.id)).toMatchObject({
      name: 'Comercial Andes Cía. Ltda.',
      emails: ['pagos@andes.ec'],
    });
    expect(first.document.buyer.name).toBe('Comercial Andes');
    expect(renamed.document.buyer.name).toBe('Comercial Andes Cía. Ltda.');
  });

  it('issues to consumidor final, by issue point code, and refuses a point it lacks', async () => {
    const ctx = await issuer();
    const { document } = await apiCreateInvoice(
      ctx,
      db,
      { ...invoice(), issuePoint: '001-001' },
      null,
      issueDeps,
    );
    expect(document.buyer).toMatchObject({ idType: '07', identification: '9999999999999' });
    await expect(
      apiCreateInvoice(ctx, db, { ...invoice(), issuePoint: '002-001' }, null, issueDeps),
    ).rejects.toMatchObject({ code: 'ISSUE_POINT_NOT_FOUND' });
    await expect(
      apiCreateInvoice(ctx, db, { ...invoice(), issuePointId: randomUUID() }, null, issueDeps),
    ).rejects.toMatchObject({ code: 'ISSUE_POINT_NOT_FOUND' });
  });

  it('returns the same document for the same Idempotency-Key, and refuses it with another body', async () => {
    const ctx = await issuer();
    const key = idempotencyKeyOf(`ped-${randomUUID()}`);
    const first = await apiCreateInvoice(ctx, db, invoice(), key, issueDeps);
    const again = await apiCreateInvoice(ctx, db, invoice(), key, issueDeps);
    expect(again).toMatchObject({ created: false, document: { id: first.document.id } });
    await expect(
      apiCreateInvoice(ctx, db, { ...invoice(), externalReference: 'PED-2' }, key, issueDeps),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    expect(() => idempotencyKeyOf('con espacios')).toThrow(/Idempotency-Key/);
  });

  it('checks the key’s scopes, and never makes a client without clients.manage', async () => {
    const reader = await keyActor('Solo lectura', ['documents.read', 'clients.read']);
    await expect(apiCreateInvoice(reader, db, invoice(), null, issueDeps)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    const noClients = await keyActor('Sin clientes', [
      'documents.issue',
      'documents.read',
      'clients.read',
    ]);
    await expect(
      apiCreateInvoice(
        noClients,
        db,
        invoice({ idType: '04', identification: '0992339411001', name: 'Nuevo' }),
        null,
        issueDeps,
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('records in the activity log which key acted, and who made it', async () => {
    // Invoices have their own timeline; the client the invoice made is in the activity log.
    const ctx = await keyActor('ERP Bodega', [
      'documents.issue',
      'documents.read',
      'clients.read',
      'clients.manage',
    ]);
    await apiCreateInvoice(
      ctx,
      db,
      invoice({ idType: '05', identification: '0912345675', name: 'Lucía Mora' }),
      null,
      issueDeps,
    );
    const { rows } = await sql<{ actor_user_id: string | null; actor_api_key_id: string }>(
      `SELECT actor_user_id, actor_api_key_id FROM audit_events
        WHERE tenant_id = $1 AND action = 'client.created' AND details->>'label' LIKE '0912345675%'`,
      [org.twinTenantId],
    );
    expect(rows).toEqual([{ actor_user_id: null, actor_api_key_id: ctx.apiKeyId }]);
    const events = await listAuditEvents(owner, db, { category: 'OPERATIONS' });
    expect(
      events.find((event) => String(event.details.label).startsWith('0912345675')),
    ).toMatchObject({
      actorName: null,
      apiKey: { name: 'ERP Bodega', createdByName: 'Ana Dueña' },
    });
  });

  it('credits an authorized invoice found by its access key, and hands out its RIDE and XML', async () => {
    const ctx = await issuer();
    const { document } = await apiCreateInvoice(
      ctx,
      db,
      invoice({ idType: '05', identification: '0102030400', name: 'Pedro Paz' }),
      null,
      issueDeps,
    );
    await expect(apiDocumentFile(ctx, db, document.id, 'ride')).rejects.toMatchObject({
      code: 'NOT_AUTHORIZED',
    });
    await authorize(document.id);
    const ride = await apiDocumentFile(ctx, db, document.accessKey, 'ride');
    expect(ride.type).toBe('application/pdf');
    expect(Buffer.from(ride.content).subarray(0, 4).toString()).toBe('%PDF');
    const xml = await apiDocumentFile(ctx, db, document.id, 'xml');
    expect(xml).toMatchObject({ type: 'application/xml' });
    expect(String(xml.content)).toContain('<autorizacion>');

    // The point says what it issues, and a void says what it voided: a factura and its nota de
    // crédito share a number.
    const me = await apiMe(ctx, db);
    expect(me.issuePoints[0]?.documentTypes).toEqual(['01', '04', '06']);
    const { document: note } = await apiCreateCreditNote(
      ctx,
      db,
      {
        invoice: document.accessKey,
        reason: 'Devolución',
        lines: [{ sourcePosition: 1, quantity: '1' }],
      },
      null,
      issueDeps,
    );
    expect(note).toMatchObject({
      type: '04',
      status: 'SIGNED',
      origin: { id: document.id, type: '01' },
    });
    await authorize(note.id);
    const voidSri = createSriClient({
      transport: createMockSri({ unknownKeys: 'VOIDED' }).transport,
    });
    expect(await apiVoidDocument(ctx, db, note.id, {}, { sri: voidSri, jobs })).toMatchObject({
      status: 'VOIDED',
    });
    const { rows } = await sql<{ details: Record<string, unknown> }>(
      `SELECT details FROM audit_events WHERE tenant_id = $1 AND action = 'document.voided'
        AND details->>'label' = $2`,
      [org.twinTenantId, note.number],
    );
    expect(rows[0]?.details).toMatchObject({ documentType: '04' });
  });

  it('issues a guía de remisión for an invoice found by its access key, with its move', async () => {
    const ctx = await issuer();
    const { document: sold } = await apiCreateInvoice(ctx, db, invoice(), null, issueDeps);
    const { document: guide, created } = await apiCreateGuide(
      ctx,
      db,
      {
        invoice: sold.accessKey,
        departureAddress: 'Av. Amazonas N24-03, Quito',
        carrier: { idType: '04', identification: '1790012345001', name: 'Transportes Andes S.A.' },
        transportStart: '2026-12-24',
        transportEnd: '2026-12-26',
        plate: 'PCQ-1234',
        recipients: [
          {
            identification: '1710034065',
            name: 'María López',
            address: 'Guayaquil',
            reason: 'Venta',
            lines: [{ name: 'Café', code: 'P-1', quantity: '2' }],
          },
        ],
      },
      `guia-${randomUUID()}`,
      issueDeps,
    );
    expect(created).toBe(true);
    expect(guide).toMatchObject({
      type: '06',
      status: 'SIGNED',
      total: '0.00',
      origin: { id: sold.id, type: '01' },
      transport: {
        plate: 'PCQ-1234',
        start: '2026-12-24',
        recipients: [{ name: 'María López', lines: [{ name: 'Café' }] }],
      },
    });
    expect(sold.transport).toBeNull();
  });

  it('answers a void or a resend once per Idempotency-Key, keeping refusals too', async () => {
    const ctx = await issuer();
    const { document } = await apiCreateInvoice(
      ctx,
      db,
      invoice({
        idType: '05',
        identification: '1710034065',
        name: 'María López',
        emails: ['maria@example.com'],
      }),
      null,
      issueDeps,
    );
    await authorize(document.id);
    const key = `resend-${randomUUID()}`;
    const run = () =>
      withIdempotency(
        ctx,
        db,
        key,
        { route: 'POST /v1/documents/{id}/email', body: null },
        async () => ({
          status: 202,
          body: await apiResendDocument(ctx, db, document.id, { jobs }),
        }),
      );
    expect(await run()).toEqual({ status: 202, body: { queued: true }, replayed: false });
    expect(await run()).toEqual({ status: 202, body: { queued: true }, replayed: true });
    await expect(
      withIdempotency(ctx, db, key, { route: 'POST /v1/documents/{id}/void', body: null }, () =>
        Promise.resolve({ status: 200, body: null }),
      ),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });

    // A refusal is the answer, and the retry gets it without running again.
    const refusedKey = `void-${randomUUID()}`;
    const theirs = randomUUID();
    const voiding = () =>
      withIdempotency(ctx, db, refusedKey, { route: 'void', body: {} }, async () => ({
        status: 200,
        body: await apiVoidDocument(ctx, db, theirs, {}, { sri: sending.sri, jobs }),
      }));
    await expect(voiding()).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await voiding()).toMatchObject({
      status: 404,
      body: { code: 'NOT_FOUND' },
      replayed: true,
    });

    // A key taken by a request still running is not run twice.
    const busy = createHash('sha256')
      .update(JSON.stringify(['x', null]))
      .digest('hex');
    await sql(
      `INSERT INTO api_idempotency (tenant_id, key, request_hash) VALUES ($1, 'busy', $2)`,
      [org.twinTenantId, busy],
    );
    await expect(
      withIdempotency(ctx, db, 'busy', { route: 'x', body: null }, () =>
        Promise.resolve({ status: 200, body: null }),
      ),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_IN_PROGRESS' });
  });

  it('never acts on another company’s documents', async () => {
    const ctx = await issuer();
    const [theirs] = await sql<{ id: string }>(
      `SELECT id FROM documents WHERE tenant_id = $1 LIMIT 1`,
      [other.twinTenantId],
    ).then(({ rows }) => rows);
    const ref = theirs?.id ?? randomUUID();
    await expect(apiDocumentFile(ctx, db, ref, 'xml')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      apiVoidDocument(ctx, db, ref, {}, { sri: sending.sri, jobs }),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('prunes stored answers after 24 hours, only in system context', async () => {
    await sql(
      `INSERT INTO api_idempotency (tenant_id, key, request_hash, status, body, created_at)
       VALUES ($1, 'old', $2, 200, '{}', now() - interval '2 days')`,
      [org.twinTenantId, 'b'.repeat(64)],
    );
    expect(
      await pruneApiIdempotency({ db, clock: { now: () => new Date() }, logger: testLogger() }),
    ).toBeGreaterThanOrEqual(1);
    await expect(sql(`SELECT app_prune_api_idempotency(now(), 10)`)).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('lists SRI’s codes with their names', () => {
    expect(apiCatalog('payment-methods').data).toContainEqual({
      code: '20',
      name: 'Otros con utilización del sistema financiero',
    });
    expect(apiCatalog('tax-rates').data).toContainEqual({
      code: '4',
      name: 'IVA 15%',
      percent: '15',
      selectable: true,
    });
    expect(() => apiCatalog('nope')).toThrow(/No catalog/);
  });
});
