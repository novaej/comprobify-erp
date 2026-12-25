import {
  createMcpEndpoint,
  listCompanyAssistantGrants,
  postgresRateLimiter,
  resolveActor,
  revokeCompanyAssistantGrant,
  systemClock,
} from '@comprobify/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assistantFixture } from './assistant-flow';
import { testLogger } from './helpers';

// ADR-070, ADR-074: the MCP server answers only a valid token for a standing grant, as the user
// in the grant's company, with the read tools.
describe('the MCP server', () => {
  let f: Awaited<ReturnType<typeof assistantFixture>>;
  let mcp: (request: Request) => Promise<Response>;
  let clientId: string;
  let token: string;
  let id = 0;

  // A JSON-RPC call as a client on the 2025 protocol sends it; the answer may come as SSE.
  const rpc = async (method: string, params: Record<string, unknown> = {}, bearer = token) => {
    const response = await mcp(
      new Request(f.resource, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2025-06-18',
          ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
      }),
    );
    const body = await response.text();
    const json = body.startsWith('{')
      ? body
      : (body
          .split('\n')
          .find((line) => line.startsWith('data: '))
          ?.slice(6) ?? '{}');
    return { response, message: JSON.parse(json) as Record<string, any> };
  };
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const { message } = await rpc('tools/call', { name, arguments: args });
    const result = message.result as { isError?: boolean; content: { text: string }[] };
    return { isError: result.isError ?? false, data: JSON.parse(result.content[0]!.text) };
  };

  beforeAll(async () => {
    f = await assistantFixture('MCP Pruebas S.A.');
    await f.grantFeature(f.org.twinTenantId, 'MCP_READ');
    mcp = createMcpEndpoint({
      db: f.db,
      auth: f.auth,
      limiter: postgresRateLimiter(f.db),
      logger: testLogger(),
      clock: systemClock,
      resource: f.resource,
    });
    clientId = await f.register('Claude');
    token = (await f.connect(clientId, f.org.twinTenantId, false)).access_token;
  });

  afterAll(() => f.db.close());

  it('asks for authorization without a token, pointing at its metadata', async () => {
    const { response } = await rpc('tools/list', {}, '');
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain(
      'resource_metadata="https://app.test/.well-known/oauth-protected-resource/mcp"',
    );
    const metadata = await f.auth.handler(
      new Request('https://app.test/.well-known/oauth-protected-resource/mcp'),
    );
    expect(await metadata.json()).toMatchObject({
      resource: f.resource,
      authorization_servers: [expect.stringContaining('https://app.test')],
    });
  });

  it('lists the read tools and answers them as the user in the grant’s company', async () => {
    const { message } = await rpc('tools/list');
    const names = (message.result.tools as { name: string }[]).map((item) => item.name);
    expect(names).toEqual(
      expect.arrayContaining(['whoami', 'search_documents', 'get_document', 'stock']),
    );
    expect(await tool('whoami')).toEqual({
      isError: false,
      data: expect.objectContaining({
        company: { name: 'MCP Pruebas S.A.', ruc: expect.any(String) },
        environment: 'test',
        role: 'OWNER',
        canOperate: false,
      }),
    });
    expect(await tool('search_documents', { limit: 5 })).toEqual({
      isError: false,
      data: { data: [], next: null },
    });
    // A refusal is an answer the assistant can read, not a failure.
    expect(await tool('get_document', { id: 'not-a-document' })).toEqual({
      isError: true,
      data: expect.objectContaining({ error: 'NOT_FOUND' }),
    });
  });

  it('refuses a token from elsewhere, and stops once the grant is revoked', async () => {
    const forged = `${token.split('.').slice(0, 2).join('.')}.c2lnbmF0dXJl`;
    expect((await rpc('tools/list', {}, forged)).response.status).toBe(401);

    const owner = await resolveActor(f.db, {
      userId: f.userId,
      tenantId: f.org.twinTenantId,
      clock: systemClock,
    });
    const grant = (await listCompanyAssistantGrants(owner, f.db)).find(
      (row) => row.clientId === clientId,
    )!;
    await revokeCompanyAssistantGrant(owner, f.db, { id: grant.id });
    const { response } = await rpc('tools/list');
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain('invalid_token');
  });
});
