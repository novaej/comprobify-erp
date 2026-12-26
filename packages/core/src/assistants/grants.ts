import { and, desc, eq, isNull, schema, sql, type Database, type IdentityDb } from '@comprobify/db';
import { z } from 'zod';
import { recordAudit } from '../audit';
import { setOAuthTenant, type Auth, type AssistantScope } from '../identity';
import {
  DomainError,
  hasFeature,
  requireFeature,
  requirePermission,
  type ActorContext,
  type Clock,
} from '../kernel';
import { listOrganizations, resolveActor } from '../tenancy';

// ADR-070, ADR-074: a member lets an AI assistant act as them on one company. The grant is
// Better Auth's consent (user, client, and the company as its reference); its scopes say
// whether the assistant may operate (with confirmation) or only read.

export const READ_SCOPES: readonly string[] = ['mcp:read', 'offline_access'];
export const WRITE_SCOPES: readonly string[] = ['mcp:read', 'mcp:write', 'offline_access'];

const scopesOf = (scope: string | null | undefined) => (scope ?? '').split(' ').filter(Boolean);

export const assistantScopesOf = (scopes: readonly string[]): AssistantScope[] =>
  scopes.includes('mcp:write') ? ['mcp:read', 'mcp:write'] : ['mcp:read'];

// The company step of the flow: a member's company whose plan has the assistants (MCP_READ).
// The test copy is a company of its own, with its own grants. Returns where the flow goes next,
// the consent screen.
export async function chooseAssistantCompany(
  deps: { db: Database; auth: Auth },
  input: { sessionId: string; userId: string; tenantId: string; oauthQuery: string; clock: Clock },
  headers: Headers,
): Promise<string> {
  const ctx = await resolveActor(deps.db, input);
  requireFeature(ctx, 'MCP_READ');
  await setOAuthTenant(deps.db.identity, input);
  const next = await deps.auth.api.oauth2Continue({
    body: { postLogin: true, oauth_query: input.oauthQuery },
    headers,
  });
  return next.url;
}

// Which of the user's companies can take an assistant: the plan must have MCP_READ.
export async function assistantCompanies(
  db: Database,
  userId: string,
  clock: Clock,
): Promise<{ tenantId: string; name: string; test: boolean; available: boolean }[]> {
  const organizations = await listOrganizations(db, userId);
  const tenants = organizations.flatMap((organization) => [
    { tenantId: organization.realTenantId, name: organization.name, test: false },
    ...(organization.twinTenantId
      ? [{ tenantId: organization.twinTenantId, name: organization.name, test: true }]
      : []),
  ]);
  return Promise.all(
    tenants.map(async (tenant) => {
      const ctx = await resolveActor(db, { userId, tenantId: tenant.tenantId, clock });
      return { ...tenant, available: hasFeature(ctx, 'MCP_READ') };
    }),
  );
}

// What the consent screen shows about the assistant asking.
export type AssistantClient = { clientId: string; name: string | null; uri: string | null };

export async function assistantClient(db: IdentityDb, clientId: string): Promise<AssistantClient> {
  const { oauthClients } = schema;
  const [row] = await db
    .select({ clientId: oauthClients.clientId, name: oauthClients.name, uri: oauthClients.uri })
    .from(oauthClients)
    .where(and(eq(oauthClients.clientId, clientId), eq(oauthClients.disabled, false)));
  if (!row) throw new DomainError('ASSISTANT_NOT_FOUND', 'No such assistant');
  return row;
}

export const assistantConsentInput = z.object({
  // The signed query the plugin sent the consent page; it says which client and scopes.
  oauthQuery: z.string().min(1),
  accept: z.boolean(),
  // Read only, or read and operate. Write needs the plan's MCP_WRITE.
  write: z.boolean().default(false),
});

// The user's answer. ctx is the user in the company chosen at the company step. Returns where
// the browser goes next: back to the assistant, with a code or with access_denied.
export async function answerAssistantConsent(
  deps: { db: Database; auth: Auth },
  ctx: ActorContext,
  raw: z.input<typeof assistantConsentInput>,
  headers: Headers,
): Promise<string> {
  const input = assistantConsentInput.parse(raw);
  requireFeature(ctx, 'MCP_READ');
  const query = new URLSearchParams(input.oauthQuery);
  const requested = scopesOf(query.get('scope'));
  const wanted = input.write && hasFeature(ctx, 'MCP_WRITE') ? WRITE_SCOPES : READ_SCOPES;
  // Never more than the assistant asked for.
  const scope = wanted.filter((item) => requested.length === 0 || requested.includes(item));
  const answer = await deps.auth.api.oauth2Consent({
    body: {
      accept: input.accept,
      ...(input.accept ? { scope: scope.join(' ') } : {}),
      oauth_query: input.oauthQuery,
    },
    headers,
  });
  if (input.accept) {
    const client = await assistantClient(deps.db.identity, query.get('client_id') ?? '');
    await deps.db.withTenant({ tenantId: ctx.tenantId }, ({ db: tx }) =>
      recordAudit(tx, {
        tenantId: ctx.tenantId,
        actorUserId: ctx.userId ?? null,
        action: 'assistant.authorized',
        details: { label: client.name ?? client.clientId, scopes: assistantScopesOf(scope) },
      }),
    );
  }
  return answer.url;
}

export type AssistantGrant = {
  id: string;
  clientId: string;
  assistant: string;
  assistantUri: string | null;
  tenantId: string;
  scopes: AssistantScope[];
  grantedAt: Date | null;
  userId: string | null;
  userName: string | null;
  userEmail: string | null;
};

async function readGrants(
  db: IdentityDb,
  where: { userId: string } | { tenantId: string },
): Promise<AssistantGrant[]> {
  const { oauthConsents, oauthClients, users } = schema;
  const rows = await db
    .select({
      id: oauthConsents.id,
      clientId: oauthConsents.clientId,
      name: oauthClients.name,
      uri: oauthClients.uri,
      tenantId: oauthConsents.referenceId,
      scopes: oauthConsents.scopes,
      grantedAt: oauthConsents.createdAt,
      userId: oauthConsents.userId,
      userName: users.name,
      userEmail: users.email,
    })
    .from(oauthConsents)
    .innerJoin(oauthClients, eq(oauthClients.clientId, oauthConsents.clientId))
    .leftJoin(users, eq(users.id, oauthConsents.userId))
    .where(
      'userId' in where
        ? eq(oauthConsents.userId, where.userId)
        : eq(oauthConsents.referenceId, where.tenantId),
    )
    .orderBy(desc(oauthConsents.createdAt));
  return rows
    .filter((row) => row.tenantId !== null)
    .map((row) => ({
      id: row.id,
      clientId: row.clientId,
      assistant: row.name ?? row.clientId,
      assistantUri: row.uri,
      tenantId: row.tenantId!,
      scopes: assistantScopesOf(row.scopes),
      grantedAt: row.grantedAt,
      userId: row.userId,
      userName: row.userName,
      userEmail: row.userEmail,
    }));
}

export type MyAssistantGrant = AssistantGrant & { companyName: string | null; test: boolean };

// Asistentes conectados in the user's account: their own grants, on any company.
export async function listMyAssistantGrants(
  db: Database,
  userId: string,
): Promise<MyAssistantGrant[]> {
  const [grants, organizations] = await Promise.all([
    readGrants(db.identity, { userId }),
    listOrganizations(db, userId),
  ]);
  const companies = new Map<string, { name: string; test: boolean }>();
  for (const organization of organizations) {
    companies.set(organization.realTenantId, { name: organization.name, test: false });
    if (organization.twinTenantId)
      companies.set(organization.twinTenantId, { name: organization.name, test: true });
  }
  return grants.map((grant) => ({
    ...grant,
    companyName: companies.get(grant.tenantId)?.name ?? null,
    test: companies.get(grant.tenantId)?.test ?? false,
  }));
}

// Every member's grants on the company in use, for its owners and admins.
export async function listCompanyAssistantGrants(
  ctx: ActorContext,
  db: Database,
): Promise<AssistantGrant[]> {
  requirePermission(ctx, 'assistants.manage');
  return readGrants(db.identity, { tenantId: ctx.tenantId });
}

export const revokeAssistantGrantInput = z.object({ id: z.uuid() });

// Revoking stops the assistant at its next call: the consent goes, its refresh tokens are
// revoked, and the MCP server checks the consent on every call, so an access token already
// issued (a JWT, which can't be revoked) stops too.
async function revoke(
  db: Database,
  grant: AssistantGrant,
  actorUserId: string,
  now: Date,
): Promise<void> {
  const { oauthConsents, oauthRefreshTokens } = schema;
  await db.identity.delete(oauthConsents).where(eq(oauthConsents.id, grant.id));
  if (grant.userId)
    await db.identity
      .update(oauthRefreshTokens)
      .set({ revoked: now })
      .where(
        and(
          eq(oauthRefreshTokens.userId, grant.userId),
          eq(oauthRefreshTokens.clientId, grant.clientId),
          eq(oauthRefreshTokens.referenceId, grant.tenantId),
          isNull(oauthRefreshTokens.revoked),
        ),
      );
  await db.withTenant({ tenantId: grant.tenantId }, ({ db: tx }) =>
    recordAudit(tx, {
      tenantId: grant.tenantId,
      actorUserId,
      action: 'assistant.revoked',
      ...(grant.userId && grant.userId !== actorUserId ? { subjectUserId: grant.userId } : {}),
      details: { label: grant.assistant },
    }),
  );
}

// From Asistentes conectados: one of the user's own grants.
export async function revokeMyAssistantGrant(
  db: Database,
  userId: string,
  raw: z.input<typeof revokeAssistantGrantInput>,
  clock: Clock,
): Promise<void> {
  const { id } = revokeAssistantGrantInput.parse(raw);
  const grant = (await readGrants(db.identity, { userId })).find((row) => row.id === id);
  if (!grant) throw new DomainError('ASSISTANT_GRANT_NOT_FOUND', 'No such grant');
  await revoke(db, grant, userId, clock.now());
}

// From the company's list: any member's grant on the company in use.
export async function revokeCompanyAssistantGrant(
  ctx: ActorContext,
  db: Database,
  raw: z.input<typeof revokeAssistantGrantInput>,
): Promise<void> {
  requirePermission(ctx, 'assistants.manage');
  const { id } = revokeAssistantGrantInput.parse(raw);
  const grant = (await readGrants(db.identity, { tenantId: ctx.tenantId })).find(
    (row) => row.id === id,
  );
  if (!grant || !ctx.userId) throw new DomainError('ASSISTANT_GRANT_NOT_FOUND', 'No such grant');
  await revoke(db, grant, ctx.userId, ctx.clock.now());
}

// The MCP server's check on every call (ADR-074): the grant still stands, with these scopes.
export async function findAssistantGrant(
  db: IdentityDb,
  input: { userId: string; clientId: string; tenantId: string },
): Promise<{ id: string; assistant: string; scopes: AssistantScope[] } | null> {
  const { oauthConsents, oauthClients } = schema;
  const [row] = await db
    .select({ id: oauthConsents.id, scopes: oauthConsents.scopes, name: oauthClients.name })
    .from(oauthConsents)
    .innerJoin(oauthClients, eq(oauthClients.clientId, oauthConsents.clientId))
    .where(
      and(
        eq(oauthConsents.userId, input.userId),
        eq(oauthConsents.clientId, input.clientId),
        eq(oauthConsents.referenceId, input.tenantId),
        eq(oauthClients.disabled, false),
      ),
    )
    .orderBy(desc(sql`${oauthConsents.updatedAt}`))
    .limit(1);
  return row
    ? { id: row.id, assistant: row.name ?? input.clientId, scopes: assistantScopesOf(row.scopes) }
    : null;
}
