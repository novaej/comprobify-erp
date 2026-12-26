import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  answerAssistantConsent,
  chooseAssistantCompany,
  createAuth,
  createKeyCipher,
  createVerifiedUser,
  fixedClock,
  onboardOrganization,
  resolveActor,
  systemClock,
  type Auth,
  type CreatedOrganization,
} from '@comprobify/core';
import { createTestP12, testRuc } from '@comprobify/core/testing';
import type { Database } from '@comprobify/db';
import { expect } from 'vitest';
import { appDatabase } from './helpers';

// ADR-074: a user with a company, and the whole OAuth flow an assistant goes through, in-process.
export async function assistantFixture(companyName: string) {
  const appUrl = 'https://app.test';
  const resource = `${appUrl}/mcp`;
  const redirectUri = 'https://assistant.example/callback';
  const password = 'correct horse battery';
  const clock = fixedClock(new Date().toISOString());
  const keyCipher = createKeyCipher('d4'.repeat(32));
  const db: Database = appDatabase();
  const auth: Auth = createAuth({
    db: db.identity,
    secret: 'integration-test-secret-integration-test-secret',
    appUrl,
    emails: { verification: () => Promise.resolve(), passwordReset: () => Promise.resolve() },
  });
  const email = `assistant.${randomUUID()}@example.com`;
  const { id: userId } = await createVerifiedUser(auth, {
    name: 'Ana Dueña',
    email,
    password,
    locale: 'es',
  });
  const ruc = testRuc();
  const org: CreatedOrganization = await onboardOrganization(
    db,
    {
      ownerUserId: userId,
      ruc,
      legalName: companyName,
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

  const sql = (text: string, values: unknown[] = []) =>
    db.withSystem('test: assistants', ({ executeSql }) => executeSql(text, values));
  // The module is coming soon, so no plan has it; the operator grants it by override.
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

  return {
    appUrl,
    resource,
    clock,
    keyCipher,
    db,
    auth,
    org,
    userId,
    email,
    sql,
    grantFeature,
    call,
    form,
    claims,
    register,
    connect,
  };
}
