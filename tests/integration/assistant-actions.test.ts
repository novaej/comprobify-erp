import {
  checkAuthorization,
  createJobs,
  createMcpEndpoint,
  createMockSri,
  createSriClient,
  postgresRateLimiter,
  pruneAssistantConfirmations,
  sendDocument,
  systemClock,
  type IssueDeps,
  type Jobs,
} from '@comprobify/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assistantFixture } from './assistant-flow';
import { appUrl, testLogger } from './helpers';

// ADR-070, ADR-074: an assistant writes in two steps. A preview changes nothing; only
// confirm_action runs it, once, within ten minutes, as the same user through the same assistant,
// and the activity log names the assistant.
describe('assistant writes', () => {
  let f: Awaited<ReturnType<typeof assistantFixture>>;
  let jobs: Jobs;
  let mcp: (request: Request) => Promise<Response>;
  let writer: string;
  let otherWriter: string;
  let reader: string;
  let id = 0;
  // The server's clock, moved ahead to let a preview expire.
  let ahead = 0;
  const clock = { now: () => new Date(Date.now() + ahead) };
  const sri = createSriClient({ transport: createMockSri({ now: () => new Date() }).transport });
  // SRI's answer once the document was voided on its portal.
  const voidedSri = createSriClient({
    transport: createMockSri({ now: () => new Date(), unknownKeys: 'VOIDED' }).transport,
  });

  const rpc = async (token: string, method: string, params: Record<string, unknown> = {}) => {
    const response = await mcp(
      new Request(f.resource, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2025-06-18',
          authorization: `Bearer ${token}`,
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
    return JSON.parse(json) as {
      result: { tools?: { name: string }[]; isError?: boolean; content?: { text: string }[] };
    };
  };
  const tool = async (token: string, name: string, args: Record<string, unknown>) => {
    const { result } = await rpc(token, 'tools/call', { name, arguments: args });
    return {
      isError: result.isError ?? false,
      data: JSON.parse(result.content![0]!.text) as Record<string, unknown>,
    };
  };
  const documents = async () =>
    (await f.sql(`SELECT id, status FROM documents WHERE tenant_id = $1`, [f.org.twinTenantId]))
      .rows as { id: string; status: string }[];

  // A buyer, not consumidor final, whose invoices can be voided.
  const invoice = {
    buyer: { idType: '05', identification: '1710034065', name: 'María López' },
    lines: [{ code: 'P-1', name: 'Café', quantity: '2', unitPrice: '10', ivaRateCode: '4' }],
    payments: [{ method: '01', amount: '23.00' }],
  };

  beforeAll(async () => {
    f = await assistantFixture('Escrituras Pruebas S.A.');
    jobs = createJobs({ connectionString: appUrl, role: 'web', logger: testLogger() });
    await jobs.start();
    for (const feature of ['MCP_READ', 'MCP_WRITE', 'DOCUMENT_VOID'])
      await f.grantFeature(f.org.twinTenantId, feature);
    const issue: IssueDeps = {
      jobs,
      keyCipher: f.keyCipher,
      appEnv: 'local',
      providerRuc: null,
      consumerFinalMaxAmount: '50.00',
    };
    mcp = createMcpEndpoint({
      db: f.db,
      auth: f.auth,
      limiter: postgresRateLimiter(f.db),
      logger: testLogger(),
      clock,
      resource: f.resource,
      actions: { issue, void: { sri: voidedSri, jobs } },
    });
    writer = (await f.connect(await f.register('Claude'), f.org.twinTenantId, true)).access_token;
    otherWriter = (await f.connect(await f.register('Otro'), f.org.twinTenantId, true))
      .access_token;
    reader = (await f.connect(await f.register('Lector'), f.org.twinTenantId, false)).access_token;
  });

  afterAll(async () => {
    await jobs.stop();
    await f.db.close();
  });

  it('offers the writes only to a grant that may operate', async () => {
    const names = async (token: string) =>
      ((await rpc(token, 'tools/list')).result.tools ?? []).map((item) => item.name);
    expect(await names(writer)).toEqual(
      expect.arrayContaining(['preview_invoice', 'preview_void', 'confirm_action']),
    );
    expect(await names(reader)).not.toContain('confirm_action');
  });

  it('previews an invoice without issuing it, then issues it once on confirmation', async () => {
    const before = (await documents()).length;
    const preview = await tool(writer, 'preview_invoice', invoice);
    expect(preview.isError).toBe(false);
    expect(preview.data).toMatchObject({
      action: 'invoice.issue',
      preview: {
        buyer: { name: 'María López', known: false },
        total: '23.00',
        paymentsMatchTotal: true,
        testEnvironment: true,
      },
    });
    expect(await documents()).toHaveLength(before);

    const confirmationId = preview.data.confirmationId as string;
    // Another assistant of the same user can't confirm it.
    expect(await tool(otherWriter, 'confirm_action', { confirmationId })).toMatchObject({
      isError: true,
      data: { error: 'CONFIRMATION_NOT_FOUND' },
    });
    const done = await tool(writer, 'confirm_action', { confirmationId });
    expect(done.isError).toBe(false);
    expect(await documents()).toHaveLength(before + 1);
    expect(await tool(writer, 'confirm_action', { confirmationId })).toMatchObject({
      isError: true,
      data: { error: 'CONFIRMATION_USED' },
    });

    // Voided through the assistant: the log names the person and the assistant.
    const issued = (done.data.document as { id: string }).id;
    const sending = { db: f.db, sri, jobs, clock: systemClock, logger: testLogger() };
    const ref = { tenantId: f.org.twinTenantId, documentId: issued };
    await sendDocument(sending, ref);
    await checkAuthorization(sending, ref);
    const voiding = await tool(writer, 'preview_void', { id: issued });
    expect(voiding.data).toMatchObject({ action: 'document.void' });
    const voided = await tool(writer, 'confirm_action', {
      confirmationId: voiding.data.confirmationId,
    });
    expect(voided).toMatchObject({ isError: false, data: { document: { status: 'VOIDED' } } });
    const logged = await f.sql(
      `SELECT actor_user_id, actor_assistant FROM audit_events
       WHERE tenant_id = $1 AND action = 'document.voided'`,
      [f.org.twinTenantId],
    );
    expect(logged.rows).toEqual([{ actor_user_id: f.userId, actor_assistant: 'Claude' }]);
  });

  it('refuses a preview past its ten minutes', async () => {
    const preview = await tool(writer, 'preview_invoice', invoice);
    ahead = 10 * 60_000 + 1000;
    expect(
      await tool(writer, 'confirm_action', { confirmationId: preview.data.confirmationId }),
    ).toMatchObject({ isError: true, data: { error: 'CONFIRMATION_EXPIRED' } });
  });

  it('keeps previews 30 days, and only the prune deletes them', async () => {
    const insert = (createdAt: Date) =>
      f.sql(
        `INSERT INTO assistant_confirmations
           (tenant_id, user_id, client_id, action, input, expires_at, created_at)
         VALUES ($1, $2, 'assistant', 'stock.adjust', '{}', $3, $3) RETURNING id`,
        [f.org.twinTenantId, f.userId, createdAt],
      );
    const old = (await insert(new Date(Date.now() - 31 * 86_400_000))).rows[0] as { id: string };
    const recent = (await insert(new Date())).rows[0] as { id: string };
    await expect(
      f.db.withTenant({ tenantId: f.org.twinTenantId }, (tx) =>
        tx.executeSql('DELETE FROM assistant_confirmations WHERE id = $1', [recent.id]),
      ),
    ).rejects.toThrow(/permission denied/);
    expect(
      await pruneAssistantConfirmations({ db: f.db, clock: systemClock, logger: testLogger() }),
    ).toBeGreaterThanOrEqual(1);
    const left = await f.sql(`SELECT id FROM assistant_confirmations WHERE id = ANY($1::uuid[])`, [
      [old.id, recent.id],
    ]);
    expect(left.rows).toEqual([{ id: recent.id }]);
  });
});
