import { randomUUID } from 'node:crypto';
import {
  createKeyCipher,
  createWebhookEndpoint,
  fixedClock,
  listWebhookEndpoints,
  onboardOrganization,
  removeWebhookEndpoint,
  resolveActor,
  rotateCertificateKeys,
  rotateWebhookSecret,
  setWebhookEndpointActive,
  updateWebhookEndpoint,
  type ActorContext,
  type CreatedOrganization,
} from '@comprobify/core';
import { createTestP12, testRuc } from '@comprobify/core/testing';
import { schema, type Database } from '@comprobify/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appDatabase } from './helpers';

// ADR-069: where a company's webhooks go. The secret is shown once and kept encrypted, the URL
// must be public HTTPS, the plan's limit counts what isn't removed, and each change is logged.
describe('webhook endpoints', () => {
  const clock = fixedClock('2026-12-24T15:00:00Z');
  const keyCipher = createKeyCipher('c7'.repeat(32));
  const deps = { keyCipher };
  let db: Database;
  let org: CreatedOrganization;
  let other: CreatedOrganization;
  let owner: ActorContext;
  let otherOwner: ActorContext;
  const sql = <T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values: unknown[] = [],
  ) => db.withSystem('test: webhook endpoints', ({ executeSql }) => executeSql<T>(text, values));

  // The module is coming soon, so the plan lacks it; the operator grants it by override.
  const withWebhooks = (ctx: ActorContext, max: number | null = null): ActorContext => ({
    ...ctx,
    entitlements: {
      features: [...ctx.entitlements.features, 'WEBHOOKS'],
      limits: { ...ctx.entitlements.limits, WEBHOOK_ENDPOINTS_MAX: max },
    },
  });

  const onboard = async (name: string) => {
    const [user] = await db.identity
      .insert(schema.users)
      .values({ name: 'Ana Dueña', email: `wh.${randomUUID()}@example.com`, emailVerified: true })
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
      { keyCipher, clock },
    );
    return { created, userId: user!.id };
  };

  beforeAll(async () => {
    db = appDatabase();
    const first = await onboard('Webhooks Pruebas S.A.');
    org = first.created;
    owner = withWebhooks(
      await resolveActor(db, { userId: first.userId, tenantId: org.twinTenantId, clock }),
    );
    const second = await onboard('Otro Webhook S.A.');
    other = second.created;
    otherOwner = withWebhooks(
      await resolveActor(db, { userId: second.userId, tenantId: other.twinTenantId, clock }),
    );
  });

  afterAll(() => db.close());

  const audit = async (action: string) =>
    (
      await sql<{ details: Record<string, unknown> }>(
        `SELECT details FROM audit_events WHERE tenant_id = $1 AND action = $2 ORDER BY id`,
        [org.twinTenantId, action],
      )
    ).rows.map((row) => row.details);

  it('shows the secret once, keeps it encrypted, and lists the endpoint with who made it', async () => {
    const { id, secret } = await createWebhookEndpoint(
      owner,
      db,
      {
        url: 'https://erp.example.com/hooks?token=abc',
        events: ['document.voided', 'document.authorized'],
        description: '  ',
      },
      deps,
    );
    expect(secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
    const [stored] = (
      await sql<{ secret: string }>('SELECT secret FROM webhook_endpoints WHERE id = $1', [id])
    ).rows;
    expect(stored!.secret).not.toContain(secret);
    expect(keyCipher.decrypt(stored!.secret)).toBe(secret);

    expect((await listWebhookEndpoints(owner, db)).find((row) => row.id === id)).toMatchObject({
      url: 'https://erp.example.com/hooks?token=abc',
      description: null,
      // In the catalogue's order, whatever order they came in.
      events: ['document.authorized', 'document.voided'],
      active: true,
      disabledReason: null,
      previousSecretUntil: null,
      createdByName: 'Ana Dueña',
    });
    // The log names the host, never the path or query, and never the secret.
    const created = await audit('webhook_endpoint.created');
    expect(created.at(-1)).toEqual({
      label: 'erp.example.com',
      events: ['document.authorized', 'document.voided'],
    });
    expect(JSON.stringify(created)).not.toContain('token');
    expect(JSON.stringify(created)).not.toContain(secret);
    // Another company never sees it.
    expect((await listWebhookEndpoints(otherOwner, db)).map((row) => row.id)).not.toContain(id);
  });

  it('refuses a URL that is not public HTTPS', async () => {
    for (const [url, reason] of [
      ['http://erp.example.com/hooks', 'HTTPS_ONLY'],
      ['https://erp.example.com:8443/hooks', 'PORT'],
      ['https://user:pass@erp.example.com/hooks', 'CREDENTIALS'],
      ['https://localhost/hooks', 'PRIVATE_HOST'],
      ['https://10.0.0.5/hooks', 'PRIVATE_HOST'],
      ['https://169.254.169.254/latest', 'PRIVATE_HOST'],
      ['https://[::1]/hooks', 'PRIVATE_HOST'],
      ['https://erp.internal/hooks', 'PRIVATE_HOST'],
    ] as const)
      await expect(
        createWebhookEndpoint(owner, db, { url, events: ['document.authorized'] }, deps),
      ).rejects.toMatchObject({ code: 'WEBHOOK_URL_INVALID', details: { reason } });
  });

  it('needs the feature and the permission, and counts the limit without removed endpoints', async () => {
    const plain = { ...owner, entitlements: { features: [], limits: {} } };
    await expect(
      createWebhookEndpoint(
        plain,
        db,
        { url: 'https://a.example.com', events: ['batch.completed'] },
        deps,
      ),
    ).rejects.toMatchObject({ code: 'FEATURE_NOT_ENABLED' });
    const viewer = {
      ...owner,
      permissions: owner.permissions.filter((p) => p !== 'webhooks.manage'),
    };
    await expect(listWebhookEndpoints(viewer, db)).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const fresh = await onboard('Limite Webhook S.A.');
    const limited = withWebhooks(
      await resolveActor(db, {
        userId: fresh.userId,
        tenantId: fresh.created.twinTenantId,
        clock,
      }),
      1,
    );
    const input = { url: 'https://a.example.com', events: ['batch.completed' as const] };
    const first = await createWebhookEndpoint(limited, db, input, deps);
    await expect(createWebhookEndpoint(limited, db, input, deps)).rejects.toMatchObject({
      code: 'LIMIT_REACHED',
    });
    await removeWebhookEndpoint(limited, db, { id: first.id });
    await expect(createWebhookEndpoint(limited, db, input, deps)).resolves.toMatchObject({
      secret: expect.any(String) as unknown,
    });
    expect(await listWebhookEndpoints(limited, db)).toHaveLength(1);
  });

  it('edits, rotates with the old secret kept 24 hours, switches off and on, and removes', async () => {
    const { id, secret } = await createWebhookEndpoint(
      owner,
      db,
      { url: 'https://erp.example.com/a', events: ['document.authorized'] },
      deps,
    );
    await updateWebhookEndpoint(owner, db, {
      id,
      url: 'https://erp.example.com/b',
      events: ['batch.completed'],
      description: 'ERP Bodega',
    });
    expect((await audit('webhook_endpoint.updated')).at(-1)).toEqual({
      label: 'ERP Bodega',
      events: ['batch.completed'],
    });

    const rotated = await rotateWebhookSecret(owner, db, { id }, deps);
    expect(rotated.secret).not.toBe(secret);
    expect(rotated.previousSecretUntil).toEqual(new Date('2026-12-25T15:00:00Z'));
    const [row] = (
      await sql<{ secret: string; previous_secret: string }>(
        'SELECT secret, previous_secret FROM webhook_endpoints WHERE id = $1',
        [id],
      )
    ).rows;
    expect(keyCipher.decrypt(row!.secret)).toBe(rotated.secret);
    expect(keyCipher.decrypt(row!.previous_secret)).toBe(secret);
    expect((await listWebhookEndpoints(owner, db)).find((e) => e.id === id)).toMatchObject({
      url: 'https://erp.example.com/b',
      description: 'ERP Bodega',
      previousSecretUntil: rotated.previousSecretUntil,
    });

    await setWebhookEndpointActive(owner, db, { id, active: false });
    expect((await listWebhookEndpoints(owner, db)).find((e) => e.id === id)).toMatchObject({
      active: false,
      disabledReason: 'MANUAL',
    });
    await setWebhookEndpointActive(owner, db, { id, active: true });
    expect((await audit('webhook_endpoint.disabled')).at(-1)).toEqual({ label: 'ERP Bodega' });
    expect((await audit('webhook_endpoint.enabled')).at(-1)).toEqual({ label: 'ERP Bodega' });

    await removeWebhookEndpoint(owner, db, { id });
    expect((await listWebhookEndpoints(owner, db)).map((e) => e.id)).not.toContain(id);
    await expect(rotateWebhookSecret(owner, db, { id }, deps)).rejects.toMatchObject({
      code: 'WEBHOOK_ENDPOINT_NOT_FOUND',
    });
    // Another company can't touch it.
    await expect(
      setWebhookEndpointActive(otherOwner, db, { id, active: false }),
    ).rejects.toMatchObject({ code: 'WEBHOOK_ENDPOINT_NOT_FOUND' });
  });

  it('re-encrypts the secrets, current and previous, with the certificate keys', async () => {
    const { id } = await createWebhookEndpoint(
      owner,
      db,
      { url: 'https://erp.example.com/rotate', events: ['document.authorized'] },
      deps,
    );
    const { secret } = await rotateWebhookSecret(owner, db, { id }, deps);
    const rotating = createKeyCipher('d8'.repeat(32), 'c7'.repeat(32));
    const tenantIds = [org.realTenantId, org.twinTenantId];
    const report = await rotateCertificateKeys(db, rotating, { commit: true, tenantIds });
    expect(report.webhookSecrets).toBeGreaterThanOrEqual(2);
    const [row] = (
      await sql<{ secret: string; previous_secret: string }>(
        'SELECT secret, previous_secret FROM webhook_endpoints WHERE id = $1',
        [id],
      )
    ).rows;
    expect(rotating.isCurrent(row!.secret) && rotating.isCurrent(row!.previous_secret)).toBe(true);
    expect(createKeyCipher('d8'.repeat(32)).decrypt(row!.secret)).toBe(secret);
    expect(
      (await rotateCertificateKeys(db, rotating, { commit: true, tenantIds })).reencrypted,
    ).toBe(0);
  });
});
