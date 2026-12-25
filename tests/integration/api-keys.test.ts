import { randomUUID } from 'node:crypto';
import {
  API_KEY_PRESETS,
  createApiKey,
  createKeyCipher,
  ecuadorDate,
  endOfEcuadorDay,
  fixedClock,
  hashApiKey,
  listApiKeys,
  onboardOrganization,
  resolveActor,
  resolveApiKey,
  revokeApiKey,
  type ActorContext,
  type CreatedOrganization,
} from '@comprobify/core';
import { createTestP12, testRuc } from '@comprobify/core/testing';
import { schema, type Database } from '@comprobify/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appDatabase } from './helpers';

// ADR-068: keys a company makes for the public API, shown once, stored as a hash, scoped by the
// app's permissions, and found by hash before the company is known.
describe('API keys', () => {
  const clock = fixedClock('2026-12-24T15:00:00Z');
  let db: Database;
  let org: CreatedOrganization;
  let other: CreatedOrganization;
  let owner: ActorContext;
  let ownerReal: ActorContext;
  let otherOwner: ActorContext;
  const sql = <T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values: unknown[] = [],
  ) => db.withSystem('test: api keys', ({ executeSql }) => executeSql<T>(text, values));

  // The module is coming soon, so the plan lacks it; the operator grants it by override.
  const withKeys = (ctx: ActorContext, max: number | null = null): ActorContext => ({
    ...ctx,
    entitlements: {
      features: [...ctx.entitlements.features, 'API_KEYS'],
      limits: { ...ctx.entitlements.limits, API_KEYS_MAX: max },
    },
  });

  const onboard = async (name: string) => {
    const [user] = await db.identity
      .insert(schema.users)
      .values({ name: 'Ana Dueña', email: `ak.${randomUUID()}@example.com`, emailVerified: true })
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

  beforeAll(async () => {
    db = appDatabase();
    const first = await onboard('Claves Pruebas S.A.');
    org = first.created;
    owner = withKeys(
      await resolveActor(db, { userId: first.userId, tenantId: org.twinTenantId, clock }),
    );
    ownerReal = withKeys(
      await resolveActor(db, { userId: first.userId, tenantId: org.realTenantId, clock }),
    );
    const second = await onboard('Otra Clave S.A.');
    other = second.created;
    otherOwner = withKeys(
      await resolveActor(db, { userId: second.userId, tenantId: other.twinTenantId, clock }),
    );
  });

  afterAll(() => db.close());

  it('shows a test key once, keeps only its hash, and lists it with who made it', async () => {
    const { id, key } = await createApiKey(owner, db, {
      name: 'ERP Bodega',
      scopes: [...API_KEY_PRESETS.ISSUE],
    });
    expect(key).toMatch(/^cpk_test_[0-9A-Za-z]{32}$/);

    const [stored] = (
      await sql<{ hash: string; prefix: string }>(
        'SELECT hash, prefix FROM api_keys WHERE id = $1',
        [id],
      )
    ).rows;
    expect(stored).toEqual({ hash: hashApiKey(key), prefix: key.slice(0, 12) });

    const listed = (await listApiKeys(owner, db)).find((row) => row.id === id);
    expect(listed).toMatchObject({
      name: 'ERP Bodega',
      prefix: key.slice(0, 12),
      scopes: [...API_KEY_PRESETS.ISSUE],
      issuePoints: [],
      createdByName: 'Ana Dueña',
      revokedAt: null,
    });
    const audit = await sql<{ action: string; details: Record<string, unknown> }>(
      `SELECT action, details FROM audit_events WHERE tenant_id = $1 AND action = 'api_key.created'`,
      [org.twinTenantId],
    );
    expect(audit.rows[0]!.details).toMatchObject({ label: 'ERP Bodega', prefix: key.slice(0, 12) });
    expect(JSON.stringify(audit.rows)).not.toContain(key);
  });

  it('resolves a key to its company, with its scopes as permissions', async () => {
    const { id, key } = await createApiKey(owner, db, {
      name: 'Lectura',
      scopes: [...API_KEY_PRESETS.READ],
    });
    const actor = await resolveApiKey(db, key, clock);
    expect(actor).toMatchObject({
      tenantId: org.twinTenantId,
      tenantMode: 'TEST',
      apiKeyId: id,
      permissions: [...API_KEY_PRESETS.READ],
      issuePointIds: null,
      standing: 'GOOD',
    });
    expect(actor!.userId).toBeUndefined();
    const [used] = (
      await sql<{ last_used_at: Date }>('SELECT last_used_at FROM api_keys WHERE id = $1', [id])
    ).rows;
    expect(used!.last_used_at.toISOString()).toBe(clock.now().toISOString());
  });

  it('refuses a malformed, unknown or revoked key, and revokes only once', async () => {
    expect(await resolveApiKey(db, 'not a key', clock)).toBeNull();
    expect(await resolveApiKey(db, `cpk_test_${'A'.repeat(32)}`, clock)).toBeNull();

    const { id, key } = await createApiKey(owner, db, {
      name: 'Vieja',
      scopes: ['documents.read'],
    });
    await revokeApiKey(owner, db, { id });
    expect(await resolveApiKey(db, key, clock)).toBeNull();
    await expect(revokeApiKey(owner, db, { id })).rejects.toMatchObject({
      code: 'API_KEY_NOT_FOUND',
    });
    const listed = (await listApiKeys(owner, db)).find((row) => row.id === id);
    expect(listed).toMatchObject({ revokedByName: 'Ana Dueña' });
    expect(listed!.revokedAt).not.toBeNull();
  });

  it('stops working after its last day, in Ecuador', async () => {
    // The lookup also checks expiry by the database's own clock, so the last day is ahead of today.
    const lastDay = ecuadorDate(new Date(Date.now() + 2 * 86_400_000));
    const end = endOfEcuadorDay(lastDay).getTime();
    const { key } = await createApiKey(owner, db, {
      name: 'Temporal',
      scopes: ['documents.read'],
      expiresOn: lastDay,
    });
    expect(
      await resolveApiKey(db, key, fixedClock(new Date(end - 60_000).toISOString())),
    ).not.toBeNull();
    expect(await resolveApiKey(db, key, fixedClock(new Date(end + 1000).toISOString()))).toBeNull();
    await expect(
      createApiKey(owner, db, {
        name: 'Pasada',
        scopes: ['documents.read'],
        expiresOn: '2026-12-23',
      }),
    ).rejects.toMatchObject({ code: 'API_KEY_EXPIRY_PAST' });
  });

  it('never holds more than its creator, and a key cannot make keys', async () => {
    const limited: ActorContext = {
      ...owner,
      permissions: owner.permissions.filter((permission) => permission !== 'documents.void'),
    };
    await expect(
      createApiKey(limited, db, { name: 'Anular', scopes: ['documents.read', 'documents.void'] }),
    ).rejects.toMatchObject({ code: 'API_KEY_SCOPE_NOT_ALLOWED' });

    const { key } = await createApiKey(owner, db, {
      name: 'Todo',
      scopes: [...API_KEY_PRESETS.ALL],
    });
    const keyActor = withKeys((await resolveApiKey(db, key, clock))!);
    await expect(
      createApiKey(keyActor, db, { name: 'Hija', scopes: ['documents.read'] }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('needs the feature, and counts active keys against the limit', async () => {
    await expect(
      createApiKey({ ...owner, entitlements: { features: [], limits: {} } }, db, {
        name: 'Sin módulo',
        scopes: ['documents.read'],
      }),
    ).rejects.toMatchObject({ code: 'FEATURE_NOT_ENABLED' });

    // Other's twin: no keys yet, room for one.
    const one = withKeys(otherOwner, 1);
    const { id } = await createApiKey(one, db, { name: 'Única', scopes: ['documents.read'] });
    await expect(
      createApiKey(one, db, { name: 'Segunda', scopes: ['documents.read'] }),
    ).rejects.toMatchObject({ code: 'LIMIT_REACHED' });
    // A revoked key frees its place.
    await revokeApiKey(one, db, { id });
    await createApiKey(one, db, { name: 'Segunda', scopes: ['documents.read'] });
  });

  it('limits a key to issue points, never beyond its creator’s', async () => {
    await expect(
      createApiKey(owner, db, {
        name: 'Sucursal',
        scopes: ['documents.read'],
        issuePoints: ['002-001'],
      }),
    ).rejects.toMatchObject({ code: 'ISSUE_POINT_NOT_FOUND' });

    const { key } = await createApiKey(owner, db, {
      name: 'Matriz',
      scopes: ['documents.read'],
      issuePoints: ['001-001'],
    });
    const [point] = (
      await sql<{ id: string }>(
        `SELECT p.id FROM issue_points p JOIN branches b ON b.id = p.branch_id
         WHERE p.tenant_id = $1 AND b.code = '001' AND p.code = '001'`,
        [org.twinTenantId],
      )
    ).rows;
    expect((await resolveApiKey(db, key, clock))!.issuePointIds).toEqual([point!.id]);

    // A creator restricted to some points passes the restriction on.
    const restricted: ActorContext = { ...owner, issuePointIds: [point!.id] };
    const made = await createApiKey(restricted, db, {
      name: 'Heredada',
      scopes: ['documents.read'],
    });
    expect((await resolveApiKey(db, made.key, clock))!.issuePointIds).toEqual([point!.id]);
    await expect(
      createApiKey({ ...owner, issuePointIds: [randomUUID()] }, db, {
        name: 'Ajena',
        scopes: ['documents.read'],
        issuePoints: ['001-001'],
      }),
    ).rejects.toMatchObject({ code: 'ISSUE_POINT_FORBIDDEN' });
  });

  it('makes live keys for the real company only once it has gone live', async () => {
    await expect(
      createApiKey(ownerReal, db, { name: 'Producción', scopes: ['documents.read'] }),
    ).rejects.toMatchObject({ code: 'API_KEY_NOT_LIVE' });

    await sql('UPDATE tenants SET live_at = now() WHERE id = $1', [org.realTenantId]);
    const { key } = await createApiKey(ownerReal, db, {
      name: 'Producción',
      scopes: ['documents.read'],
    });
    expect(key).toMatch(/^cpk_live_/);
    expect(await resolveApiKey(db, key, clock)).toMatchObject({
      tenantId: org.realTenantId,
      tenantMode: 'PRODUCTION',
    });
  });

  it('keeps each company’s keys to itself', async () => {
    const mine = await listApiKeys(owner, db);
    const theirs = await listApiKeys(otherOwner, db);
    expect(mine.length).toBeGreaterThan(0);
    expect(theirs.map((row) => row.id)).not.toEqual(expect.arrayContaining([mine[0]!.id]));
    await expect(revokeApiKey(otherOwner, db, { id: mine[0]!.id })).rejects.toMatchObject({
      code: 'API_KEY_NOT_FOUND',
    });
  });

  it('lets the app record use and revoke a key, and nothing else', async () => {
    const { id } = await createApiKey(owner, db, { name: 'Fija', scopes: ['documents.read'] });
    const asApp = (text: string) =>
      db.withTenant({ tenantId: org.twinTenantId }, ({ executeSql }) => executeSql(text, [id]));
    await expect(asApp("UPDATE api_keys SET name = 'Otra' WHERE id = $1")).rejects.toMatchObject({
      code: '42501',
    });
    await expect(asApp('DELETE FROM api_keys WHERE id = $1')).rejects.toMatchObject({
      code: '42501',
    });
    await revokeApiKey(owner, db, { id });
    // Revoked stays revoked.
    await expect(
      asApp('UPDATE api_keys SET revoked_at = NULL, revoked_by = NULL WHERE id = $1'),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
