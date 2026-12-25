import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  answerAssistantConsent,
  chooseAssistantCompany,
  createAuth,
  createKeyCipher,
  createVerifiedUser,
  findAssistantGrant,
  fixedClock,
  listCompanyAssistantGrants,
  listMyAssistantGrants,
  onboardOrganization,
  resolveActor,
  revokeCompanyAssistantGrant,
  revokeMyAssistantGrant,
  systemClock,
  type Auth,
  type CreatedOrganization,
} from '@comprobify/core';
import { createTestP12, testRuc } from '@comprobify/core/testing';
import type { Database } from '@comprobify/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appDatabase } from './helpers';

// ADR-070, ADR-074: an assistant registers, the user signs in, picks the company and consents,
// and the assistant gets a token bound to the MCP server and that company; revoking stops it.
describe('assistant OAuth', () => {
  const appUrl = 'https://app.test';
  const resource = `${appUrl}/mcp`;
  const redirectUri = 'https://assistant.example/callback';
  const password = 'correct horse battery';
  const clock = fixedClock(new Date().toISOString());
  const keyCipher = createKeyCipher('d4'.repeat(32));
  let db: Database;
  let auth: Auth;
  let org: CreatedOrganization;
  let userId: string;
  let email: string;

  const sql = (text: string, values: unknown[] = []) =>
    db.withSystem('test: assistant oauth', ({ executeSql }) => executeSql(text, values));
  const grantFeature = (tenantId: string, feature: string) =>
    sql(
      `INSERT INTO tenant_feature_overrides
         (tenant_id, feature_key, feature_kind, effect, limit_value, reason, created_by)
       VALUES ($1, $2, 'BOOLEAN', 'GRANT', NULL, 'test', $3)`,
      [tenantId, feature, userId],
    );

  const call = (path: string, init: RequestInit = {}) =>
    auth.handler(new Request(`${appUrl}/api/auth${path}`, init));
  const form = (fields: Record<string, string>) => ({
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  });
  const claims = (jwt: string) =>
    JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString()) as Record<string, unknown>;
  const queryOf = (location: string) => new URL(location, appUrl).search.slice(1);

  const register = async (name: string) => {
    const response = await call('/oauth2/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: name,
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        scope: 'mcp:read mcp:write offline_access',
      }),
    });
    expect(response.status).toBe(201);
    return ((await response.json()) as { client_id: string }).client_id;
  };

  const signIn = async () => {
    const result = await auth.api.signInEmail({ body: { email, password }, returnHeaders: true });
    const cookie = result.headers.get('set-cookie')?.split(';')[0] ?? '';
    const headers = new Headers({ cookie });
    const session = await auth.api.getSession({ headers });
    return { headers, sessionId: session!.session.id };
  };

  // The whole flow up to the tokens. `write` is what the user picks on the consent screen.
  const connect = async (clientId: string, tenantId: string, write: boolean) => {
    const { headers, sessionId } = await signIn();
    const verifier = randomBytes(32).toString('base64url');
    const authorize = await call(
      `/oauth2/authorize?${new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: 'mcp:read mcp:write offline_access',
        state: 'xyz',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        resource,
      }).toString()}`,
      { headers },
    );
    const toCompany = authorize.headers.get('location') ?? '';
    expect(new URL(toCompany, appUrl).pathname).toBe('/oauth/company');

    const toConsent = await chooseAssistantCompany(
      { db, auth },
      { sessionId, userId, tenantId, oauthQuery: queryOf(toCompany), clock: systemClock },
      headers,
    );
    expect(new URL(toConsent, appUrl).pathname).toBe('/oauth/consent');

    const ctx = await resolveActor(db, { userId, tenantId, clock: systemClock });
    const back = new URL(
      await answerAssistantConsent(
        { db, auth },
        ctx,
        { oauthQuery: queryOf(toConsent), accept: true, write },
        headers,
      ),
    );
    expect(`${back.origin}${back.pathname}`).toBe(redirectUri);
    expect(back.searchParams.get('state')).toBe('xyz');

    const token = await call(
      '/oauth2/token',
      form({
        grant_type: 'authorization_code',
        code: back.searchParams.get('code')!,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: verifier,
        resource,
      }),
    );
    expect(token.status).toBe(200);
    return (await token.json()) as { access_token: string; refresh_token: string; scope: string };
  };

  beforeAll(async () => {
    db = appDatabase();
    auth = createAuth({
      db: db.identity,
      secret: 'integration-test-secret-integration-test-secret',
      appUrl,
      emails: { verification: () => Promise.resolve(), passwordReset: () => Promise.resolve() },
    });
    email = `assistant.${randomUUID()}@example.com`;
    ({ id: userId } = await createVerifiedUser(auth, {
      name: 'Ana Dueña',
      email,
      password,
      locale: 'es',
    }));
    const ruc = testRuc();
    org = await onboardOrganization(
      db,
      {
        ownerUserId: userId,
        ruc,
        legalName: 'Asistentes Pruebas S.A.',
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
    // The module is coming soon, so no plan has it; the operator grants it by override.
    await grantFeature(org.twinTenantId, 'MCP_READ');
  });

  afterAll(() => db.close());

  it('gives a token for the MCP server and the chosen company, read only without MCP_WRITE', async () => {
    const clientId = await register('Claude');
    const tokens = await connect(clientId, org.twinTenantId, true);
    expect(tokens.scope.split(' ').sort()).toEqual(['mcp:read', 'offline_access']);
    expect(claims(tokens.access_token)).toMatchObject({
      sub: userId,
      azp: clientId,
      tid: org.twinTenantId,
      scope: 'mcp:read offline_access',
    });
    expect([claims(tokens.access_token).aud].flat()).toContain(resource);
    expect(
      await findAssistantGrant(db.identity, { userId, clientId, tenantId: org.twinTenantId }),
    ).toEqual({ scopes: ['mcp:read'] });

    const mine = await listMyAssistantGrants(db, userId);
    expect(mine.find((grant) => grant.clientId === clientId)).toMatchObject({
      assistant: 'Claude',
      companyName: 'Asistentes Pruebas S.A.',
      test: true,
      scopes: ['mcp:read'],
    });
    const logged = await sql(
      `SELECT details FROM audit_events WHERE tenant_id = $1 AND action = 'assistant.authorized'`,
      [org.twinTenantId],
    );
    expect(logged.rows.at(-1)).toMatchObject({
      details: { label: 'Claude', scopes: ['mcp:read'] },
    });
  });

  it('lets it operate with MCP_WRITE and the user choosing so, and its refresh token works', async () => {
    await grantFeature(org.twinTenantId, 'MCP_WRITE');
    const clientId = await register('ChatGPT');
    const tokens = await connect(clientId, org.twinTenantId, true);
    expect(tokens.scope.split(' ').sort()).toEqual(['mcp:read', 'mcp:write', 'offline_access']);
    const refreshed = await call(
      '/oauth2/token',
      form({
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh_token,
        client_id: clientId,
        resource,
      }),
    );
    expect(refreshed.status).toBe(200);
  });

  it('refuses a company whose plan lacks the assistants', async () => {
    const clientId = await register('Otro');
    await expect(connect(clientId, org.realTenantId, false)).rejects.toMatchObject({
      code: 'FEATURE_NOT_ENABLED',
    });
  });

  it('stops the assistant once revoked, by the owner or the user', async () => {
    const clientId = await register('Revocado');
    const tokens = await connect(clientId, org.twinTenantId, false);
    const owner = await resolveActor(db, { userId, tenantId: org.twinTenantId, clock });
    const grant = (await listCompanyAssistantGrants(owner, db)).find(
      (row) => row.clientId === clientId,
    )!;
    expect(grant).toMatchObject({ userName: 'Ana Dueña', userEmail: email });

    await revokeCompanyAssistantGrant(owner, db, { id: grant.id });
    expect(
      await findAssistantGrant(db.identity, { userId, clientId, tenantId: org.twinTenantId }),
    ).toBeNull();
    const refused = await call(
      '/oauth2/token',
      form({
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh_token,
        client_id: clientId,
        resource,
      }),
    );
    expect(refused.status).toBe(400);
    const logged = await sql(
      `SELECT details FROM audit_events WHERE tenant_id = $1 AND action = 'assistant.revoked'`,
      [org.twinTenantId],
    );
    expect(logged.rows.at(-1)).toMatchObject({ details: { label: 'Revocado' } });

    const again = await register('Mío');
    await connect(again, org.twinTenantId, false);
    const mine = (await listMyAssistantGrants(db, userId)).find((row) => row.clientId === again)!;
    await revokeMyAssistantGrant(db, userId, { id: mine.id }, systemClock);
    await expect(
      revokeMyAssistantGrant(db, userId, { id: mine.id }, systemClock),
    ).rejects.toMatchObject({ code: 'ASSISTANT_GRANT_NOT_FOUND' });
  });
});
