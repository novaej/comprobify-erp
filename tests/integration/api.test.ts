import { randomUUID } from 'node:crypto';
import {
  apiClient,
  apiClients,
  apiDocument,
  apiDocuments,
  apiMe,
  apiProducts,
  authenticateApiKey,
  createApiKey,
  createClient,
  createKeyCipher,
  createProduct,
  DEFAULT_API_RATE_LIMIT,
  fixedClock,
  listApiKeys,
  onboardOrganization,
  postgresRateLimiter,
  pruneApiUsage,
  recordApiRequest,
  resolveActor,
  revokeApiKey,
  type ActorContext,
  type ApiKeyScope,
  type CreatedOrganization,
} from '@comprobify/core';
import { createTestP12, testRuc } from '@comprobify/core/testing';
import { schema, type Database } from '@comprobify/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appDatabase, insertTestDocument, testLogger } from './helpers';

// ADR-067: the read API's core, as the /v1 endpoints call it: a key in, the plan's API checked,
// the same reads the screens use reshaped, the rate limit and the key's daily count.
describe('the read API', () => {
  const clock = fixedClock('2026-12-24T15:00:30Z');
  let db: Database;
  let org: CreatedOrganization;
  let other: CreatedOrganization;
  let owner: ActorContext;
  let ownerUserId: string;
  const sql = <T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values: unknown[] = [],
  ) => db.withSystem('test: the read API', ({ executeSql }) => executeSql<T>(text, values));

  // The module is coming soon, so the operator grants it by override, as in production today.
  const grant = (tenantId: string, key: string, kind = 'BOOLEAN', value: number | null = null) =>
    sql(
      `INSERT INTO tenant_feature_overrides
         (tenant_id, feature_key, feature_kind, effect, limit_value, reason, created_by)
       VALUES ($1, $2, $3, $4, $5, 'test', $6)`,
      [tenantId, key, kind, kind === 'BOOLEAN' ? 'GRANT' : 'LIMIT', value, ownerUserId],
    );

  const onboard = async (name: string) => {
    const [user] = await db.identity
      .insert(schema.users)
      .values({ name: 'Ana Dueña', email: `api.${randomUUID()}@example.com`, emailVerified: true })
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
      { keyCipher: createKeyCipher('c7'.repeat(32)), clock },
    );
    return { created, userId: user!.id };
  };

  // A test key for the twin, from an owner who has the keys page.
  const newKey = async (
    name: string,
    scopes: ApiKeyScope[] = ['documents.read', 'clients.read', 'catalog.read'],
  ) => (await createApiKey(owner, db, { name, scopes })).key;

  beforeAll(async () => {
    db = appDatabase();
    const first = await onboard('API Lectura S.A.');
    org = first.created;
    ownerUserId = first.userId;
    for (const key of ['API_KEYS', 'API_ACCESS']) await grant(org.twinTenantId, key);
    await grant(org.twinTenantId, 'API_KEYS_MAX', 'LIMIT', null);
    owner = await resolveActor(db, { userId: ownerUserId, tenantId: org.twinTenantId, clock });
    other = (await onboard('Otra Lectura S.A.')).created;
  });

  afterAll(async () => {
    await db.close();
  });

  it('takes a key only where the plan has the API', async () => {
    const key = await newKey('Sin API todavía');
    await sql(
      `UPDATE tenant_feature_overrides SET active = false WHERE tenant_id = $1 AND feature_key = 'API_ACCESS'`,
      [org.twinTenantId],
    );
    await expect(authenticateApiKey(db, key, clock)).rejects.toMatchObject({
      code: 'FEATURE_NOT_ENABLED',
    });
    await sql(
      `UPDATE tenant_feature_overrides SET active = true WHERE tenant_id = $1 AND feature_key = 'API_ACCESS'`,
      [org.twinTenantId],
    );
    const ctx = await authenticateApiKey(db, key, clock);
    expect(ctx).toMatchObject({ tenantId: org.twinTenantId, tenantMode: 'TEST' });
    expect(await authenticateApiKey(db, 'cpk_test_' + 'x'.repeat(32), clock)).toBeNull();
  });

  it('says who the key is: its company, its scopes and its issue points', async () => {
    const ctx = (await authenticateApiKey(db, await newKey('ERP Bodega'), clock))!;
    const me = await apiMe(ctx, db);
    expect(me.company).toMatchObject({ id: org.twinTenantId, live: false });
    expect(me.key).toMatchObject({ name: 'ERP Bodega', expiresAt: null });
    expect(me.key.scopes.sort()).toEqual(['catalog.read', 'clients.read', 'documents.read']);
    expect(me.issuePoints).toEqual([
      {
        id: expect.any(String) as unknown,
        code: '001-001',
        branchName: 'Matriz',
        documentTypes: ['01'],
      },
    ]);
  });

  it('lists documents newest first, a page at a time, and finds one by its access key', async () => {
    const older = await insertTestDocument(db, org.twinTenantId, { issueDate: '2026-12-01' });
    const newer = await insertTestDocument(db, org.twinTenantId, { issueDate: '2026-12-20' });
    await insertTestDocument(db, other.twinTenantId, { issueDate: '2026-12-21' });
    const ctx = (await authenticateApiKey(db, await newKey('Documentos'), clock))!;

    const first = await apiDocuments(ctx, db, { limit: '1' });
    expect(first.data.map((doc) => doc.id)).toEqual([newer.id]);
    expect(first.data[0]).toMatchObject({ type: '01', total: '11.50', status: 'SIGNED' });
    const second = await apiDocuments(ctx, db, { limit: '1', after: first.next! });
    expect(second.data.map((doc) => doc.id)).toEqual([older.id]);
    expect(second.next).toBeNull();
    expect((await apiDocuments(ctx, db, { from: '2026-12-10' })).data).toHaveLength(1);

    const byKey = await apiDocument(ctx, db, newer.accessKey);
    expect(byKey).toMatchObject({
      id: newer.id,
      accessKey: newer.accessKey,
      environment: '1',
      authorization: null,
      lines: [{ code: 'P-1', quantity: expect.any(String) as unknown, subtotal: '10.00' }],
    });
    expect((await apiDocument(ctx, db, newer.id)).id).toBe(newer.id);
  });

  it('never shows another company’s document, and refuses a query it can’t read', async () => {
    const theirs = await insertTestDocument(db, other.twinTenantId);
    const ctx = (await authenticateApiKey(db, await newKey('Aislada'), clock))!;
    for (const ref of [theirs.id, theirs.accessKey, 'no-es-un-id'])
      await expect(apiDocument(ctx, db, ref)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(apiDocuments(ctx, db, { limit: '500' })).rejects.toMatchObject({
      name: 'ZodError',
    });
  });

  it('checks a key’s scopes as it checks a person’s permissions', async () => {
    const ctx = (await authenticateApiKey(
      db,
      await newKey('Solo clientes', ['clients.read']),
      clock,
    ))!;
    await expect(apiDocuments(ctx, db, {})).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(apiProducts(ctx, db, {})).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('pages through clients and products oldest first, and finds one by its identification or code', async () => {
    const made = [];
    for (const [identification, name] of [
      ['1710034065', 'Cliente Uno'],
      ['0992339411001', 'Cliente Dos'],
      ['1790012345001', 'Cliente Tres'],
    ] as const)
      made.push(
        await createClient(owner, db, {
          idType: identification.length === 10 ? '05' : '04',
          identification,
          name,
          emails: [],
          phone: null,
          address: null,
        }),
      );
    await createProduct(owner, db, {
      code: 'API-1',
      name: 'Servicio API',
      kind: 'SERVICE',
      price: '25.50',
      ivaRateCode: '4',
    });
    const ctx = (await authenticateApiKey(db, await newKey('Maestros'), clock))!;
    const page = await apiClients(ctx, db, { limit: '2' });
    expect(page.data.map((client) => client.name)).toEqual(['Cliente Uno', 'Cliente Dos']);
    const rest = await apiClients(ctx, db, { limit: '2', after: page.next! });
    expect(rest.data.map((client) => client.name)).toEqual(['Cliente Tres']);
    expect(rest.next).toBeNull();
    const [found] = (await apiClients(ctx, db, { identification: '0992339411001' })).data;
    expect(found).toMatchObject({ name: 'Cliente Dos', idType: '04', active: true });
    expect(await apiClient(ctx, db, found!.id)).toEqual(found);
    const products = await apiProducts(ctx, db, { code: 'API-1' });
    expect(products.data).toEqual([
      expect.objectContaining({ code: 'API-1', price: '25.500000', kind: 'SERVICE' }),
    ]);
  });

  it('counts each minute’s requests for the company and refuses past its limit', async () => {
    const ctx = (await authenticateApiKey(db, await newKey('Límite'), clock))!;
    // Without API_RATE_LIMIT on the plan, the default applies, never 0.
    const limiter = postgresRateLimiter(db);
    const first = await limiter.take(ctx);
    expect(first).toMatchObject({ allowed: true, limit: DEFAULT_API_RATE_LIMIT, resetSeconds: 30 });
    const tight = {
      ...ctx,
      entitlements: {
        ...ctx.entitlements,
        limits: { ...ctx.entitlements.limits, API_RATE_LIMIT: 3 },
      },
    };
    const results = [];
    for (let i = 0; i < 3; i++) results.push(await limiter.take(tight));
    // The company's window already holds the earlier key's requests this minute.
    expect(results.at(-1)).toMatchObject({ allowed: false, remaining: 0 });
    // The next minute starts again.
    const later = { ...tight, clock: fixedClock('2026-12-24T15:01:05Z') };
    expect(await limiter.take(later)).toMatchObject({ allowed: true, remaining: 2 });
    const unlimited = {
      ...ctx,
      entitlements: {
        ...ctx.entitlements,
        limits: { ...ctx.entitlements.limits, API_RATE_LIMIT: null },
      },
    };
    expect(await limiter.take(unlimited)).toMatchObject({ allowed: true, limit: null });
  });

  it('shows each key’s requests of the last 30 days on the keys page, and prunes old counts', async () => {
    const { id, key } = await createApiKey(owner, db, {
      name: 'Contada',
      scopes: ['documents.read'],
    });
    const ctx = (await authenticateApiKey(db, key, clock))!;
    await recordApiRequest(ctx, db, 200);
    await recordApiRequest(ctx, db, 200);
    await recordApiRequest(ctx, db, 404);
    await recordApiRequest(ctx, db, 500);
    await sql(
      `INSERT INTO api_key_usage (tenant_id, api_key_id, day, succeeded) VALUES
         ($1, $2, '2026-11-01', 7), ($1, $2, '2024-11-01', 9)`,
      [org.twinTenantId, id],
    );
    const [counted] = await sql<{ succeeded: number; refused: number; failed: number }>(
      `SELECT succeeded, refused, failed FROM api_key_usage WHERE api_key_id = $1 AND day = '2026-12-24'`,
      [id],
    ).then(({ rows }) => rows);
    expect(counted).toEqual({ succeeded: 2, refused: 1, failed: 1 });
    const listed = (await listApiKeys(owner, db)).find((row) => row.id === id);
    expect(listed?.requests30d).toBe(4);

    expect(await pruneApiUsage({ db, clock, logger: testLogger() })).toBe(1);
    const { rows } = await sql(
      `SELECT day::text FROM api_key_usage WHERE api_key_id = $1 ORDER BY day`,
      [id],
    );
    expect(rows.map((row) => row.day)).toEqual(['2026-11-01', '2026-12-24']);
    // Only past the retention, and only in system context.
    await expect(sql(`SELECT app_prune_api_key_usage('2026-01-01', 10)`)).rejects.toMatchObject({
      code: '42501',
    });
    await expect(
      db.withTenant({ tenantId: org.twinTenantId }, ({ executeSql }) =>
        executeSql(`SELECT app_prune_api_key_usage('2020-01-01', 10)`),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('stops a revoked key on its next request', async () => {
    const { id, key } = await createApiKey(owner, db, {
      name: 'Revocable',
      scopes: ['documents.read'],
    });
    expect(await authenticateApiKey(db, key, clock)).not.toBeNull();
    await revokeApiKey(owner, db, { id });
    expect(await authenticateApiKey(db, key, clock)).toBeNull();
  });
});
