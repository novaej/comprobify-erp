import {
  authServerMetadata,
  findAssistantGrant,
  listCompanyAssistantGrants,
  listMyAssistantGrants,
  resolveActor,
  revokeCompanyAssistantGrant,
  revokeMyAssistantGrant,
  systemClock,
} from '@comprobify/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assistantFixture } from './assistant-flow';

// ADR-070, ADR-074: an assistant registers, the user signs in, picks the company and consents,
// and the assistant gets a token bound to the MCP server and that company; revoking stops it.
describe('assistant OAuth', () => {
  let f: Awaited<ReturnType<typeof assistantFixture>>;

  beforeAll(async () => {
    f = await assistantFixture('Asistentes Pruebas S.A.');
    await f.grantFeature(f.org.twinTenantId, 'MCP_READ');
  });

  afterAll(() => f.db.close());

  it('gives a token for the MCP server and the chosen company, read only without MCP_WRITE', async () => {
    const clientId = await f.register('Claude');
    const tokens = await f.connect(clientId, f.org.twinTenantId, true);
    expect(tokens.scope.split(' ').sort()).toEqual(['mcp:read', 'offline_access']);
    expect(f.claims(tokens.access_token)).toMatchObject({
      sub: f.userId,
      azp: clientId,
      tid: f.org.twinTenantId,
      scope: 'mcp:read offline_access',
    });
    expect([f.claims(tokens.access_token).aud].flat()).toContain(f.resource);
    expect(
      await findAssistantGrant(f.db.identity, {
        userId: f.userId,
        clientId,
        tenantId: f.org.twinTenantId,
      }),
    ).toMatchObject({ scopes: ['mcp:read'] });

    const mine = await listMyAssistantGrants(f.db, f.userId);
    expect(mine.find((grant) => grant.clientId === clientId)).toMatchObject({
      assistant: 'Claude',
      companyName: 'Asistentes Pruebas S.A.',
      test: true,
      scopes: ['mcp:read'],
    });
    const logged = await f.sql(
      `SELECT details FROM audit_events WHERE tenant_id = $1 AND action = 'assistant.authorized'`,
      [f.org.twinTenantId],
    );
    expect(logged.rows.at(-1)).toMatchObject({
      details: { label: 'Claude', scopes: ['mcp:read'] },
    });
  });

  it('lets it operate with MCP_WRITE and the user choosing so, and its refresh token works', async () => {
    await f.grantFeature(f.org.twinTenantId, 'MCP_WRITE');
    const clientId = await f.register('ChatGPT');
    const tokens = await f.connect(clientId, f.org.twinTenantId, true);
    expect(tokens.scope.split(' ').sort()).toEqual(['mcp:read', 'mcp:write', 'offline_access']);
    const refreshed = await f.call(
      '/oauth2/token',
      f.form({
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh_token,
        client_id: clientId,
        resource: f.resource,
      }),
    );
    expect(refreshed.status).toBe(200);
  });

  it('advertises only what it serves, and refuses a token without a person', async () => {
    const metadata = (await (
      await authServerMetadata(f.auth)(
        new Request(`${f.appUrl}/.well-known/oauth-authorization-server/api/auth`),
      )
    ).json()) as Record<string, unknown>;
    expect(metadata.grant_types_supported).toEqual(['authorization_code', 'refresh_token']);
    expect(metadata).not.toHaveProperty('introspection_endpoint');
    expect(metadata).not.toHaveProperty('backchannel_logout_supported');

    const registered = await f.call('/oauth2/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Máquina',
        redirect_uris: ['https://example.com/callback'],
        grant_types: ['client_credentials'],
        token_endpoint_auth_method: 'client_secret_post',
      }),
    });
    expect(registered.status).toBeGreaterThanOrEqual(400);
  });

  it('refuses a company whose plan lacks the assistants', async () => {
    const clientId = await f.register('Otro');
    await expect(f.connect(clientId, f.org.realTenantId, false)).rejects.toMatchObject({
      code: 'FEATURE_NOT_ENABLED',
    });
  });

  it('stops the assistant once revoked, by the owner or the user', async () => {
    const clientId = await f.register('Revocado');
    const tokens = await f.connect(clientId, f.org.twinTenantId, false);
    const owner = await resolveActor(f.db, {
      userId: f.userId,
      tenantId: f.org.twinTenantId,
      clock: f.clock,
    });
    const grant = (await listCompanyAssistantGrants(owner, f.db)).find(
      (row) => row.clientId === clientId,
    )!;
    expect(grant).toMatchObject({ userName: 'Ana Dueña', userEmail: f.email });

    await revokeCompanyAssistantGrant(owner, f.db, { id: grant.id });
    expect(
      await findAssistantGrant(f.db.identity, {
        userId: f.userId,
        clientId,
        tenantId: f.org.twinTenantId,
      }),
    ).toBeNull();
    const refused = await f.call(
      '/oauth2/token',
      f.form({
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh_token,
        client_id: clientId,
        resource: f.resource,
      }),
    );
    expect(refused.status).toBe(400);
    const logged = await f.sql(
      `SELECT details FROM audit_events WHERE tenant_id = $1 AND action = 'assistant.revoked'`,
      [f.org.twinTenantId],
    );
    expect(logged.rows.at(-1)).toMatchObject({ details: { label: 'Revocado' } });

    const again = await f.register('Mío');
    await f.connect(again, f.org.twinTenantId, false);
    const mine = (await listMyAssistantGrants(f.db, f.userId)).find(
      (row) => row.clientId === again,
    )!;
    await revokeMyAssistantGrant(f.db, f.userId, { id: mine.id }, systemClock);
    await expect(
      revokeMyAssistantGrant(f.db, f.userId, { id: mine.id }, systemClock),
    ).rejects.toMatchObject({ code: 'ASSISTANT_GRANT_NOT_FOUND' });
  });
});
