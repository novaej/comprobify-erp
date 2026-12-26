import { createHash, randomInt } from 'node:crypto';
import {
  aliasedTable,
  and,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  or,
  schema,
  sql,
  type Database,
  type Tx,
} from '@comprobify/db';
import { z } from 'zod';
import { recordAudit } from '../audit';
import { loadEntitlements, subscriptionState } from '../entitlements';
import {
  DomainError,
  endOfEcuadorDay,
  ecuadorDate,
  requireFeature,
  requirePermission,
  requireWithinLimit,
  type ActorContext,
  type Clock,
} from '../kernel';
import { apiRequestsLast30Days } from './api-key-usage';
import type { Permission } from './roles';

// ADR-068: what a key may be given. The app's own permissions, limited to what the API serves, so
// core checks a key exactly as it checks a person (FR-ROLE-3). Never api_keys.manage: a key can't
// make keys.
export const API_KEY_SCOPES = [
  'documents.read',
  'documents.issue',
  'documents.void',
  'clients.read',
  'clients.manage',
  'catalog.read',
  'catalog.manage',
] as const satisfies readonly Permission[];
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

// The creation dialog's starting points; any subset can be chosen instead.
export const API_KEY_PRESETS = {
  READ: ['documents.read', 'clients.read', 'catalog.read'],
  ISSUE: ['documents.read', 'documents.issue', 'clients.read', 'clients.manage', 'catalog.read'],
  ALL: API_KEY_SCOPES,
} as const satisfies Record<string, readonly ApiKeyScope[]>;

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const SECRET_LENGTH = 32;
// What a key looks like; anything else is refused before it is hashed.
export const API_KEY_FORMAT = /^cpk_(live|test)_[0-9A-Za-z]{32}$/;
// last_used_at is a hint for the page, not a log: one write a minute is enough.
const LAST_USED_EVERY_MS = 60_000;

export const hashApiKey = (key: string) => createHash('sha256').update(key).digest('hex');

// 32 base62 characters, 190 bits; randomInt draws each without modulo bias.
function newKey(mode: ActorContext['tenantMode']): string {
  let secret = '';
  for (let i = 0; i < SECRET_LENGTH; i++) secret += BASE62[randomInt(BASE62.length)];
  return `cpk_${mode === 'PRODUCTION' ? 'live' : 'test'}_${secret}`;
}

function canManage(ctx: ActorContext) {
  requireFeature(ctx, 'API_KEYS');
  requirePermission(ctx, 'api_keys.manage');
}

export type ApiKeyView = {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  // `001-001`; empty means every issue point.
  issuePoints: string[];
  createdByName: string | null;
  createdAt: Date;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  revokedByName: string | null;
  // Requests over the last 30 days, today included (ADR-067).
  requests30d: number;
};

// The company's keys, newest first, revoked ones included: who made and revoked each stays visible.
export async function listApiKeys(ctx: ActorContext, db: Database): Promise<ApiKeyView[]> {
  canManage(ctx);
  return db.withTenant({ tenantId: ctx.tenantId }, async ({ db: tx }) => {
    const { apiKeys, users, issuePoints, branches } = schema;
    const revoker = aliasedTable(users, 'revoker');
    const rows = await tx
      .select({
        id: apiKeys.id,
        name: apiKeys.name,
        prefix: apiKeys.prefix,
        scopes: apiKeys.scopes,
        issuePointIds: apiKeys.issuePointIds,
        createdByName: users.name,
        createdAt: apiKeys.createdAt,
        lastUsedAt: apiKeys.lastUsedAt,
        expiresAt: apiKeys.expiresAt,
        revokedAt: apiKeys.revokedAt,
        revokedByName: revoker.name,
      })
      .from(apiKeys)
      .leftJoin(users, eq(users.id, apiKeys.createdBy))
      .leftJoin(revoker, eq(revoker.id, apiKeys.revokedBy))
      .orderBy(desc(apiKeys.id));
    const pointIds = [...new Set(rows.flatMap((row) => row.issuePointIds ?? []))];
    const points =
      pointIds.length === 0
        ? []
        : await tx
            .select({ id: issuePoints.id, branch: branches.code, point: issuePoints.code })
            .from(issuePoints)
            .innerJoin(branches, eq(branches.id, issuePoints.branchId))
            .where(inArray(issuePoints.id, pointIds));
    const codeOf = new Map(points.map((p) => [p.id, `${p.branch}-${p.point}`]));
    const requests = await apiRequestsLast30Days(
      tx,
      rows.map((row) => row.id),
      ecuadorDate(ctx.clock.now()),
    );
    return rows.map(({ issuePointIds, ...row }) => ({
      ...row,
      issuePoints: (issuePointIds ?? []).map((id) => codeOf.get(id) ?? '?').sort(),
      requests30d: requests.get(row.id) ?? 0,
    }));
  });
}

export const createApiKeyInput = z.object({
  name: z.string().trim().min(1).max(80),
  scopes: z.array(z.enum(API_KEY_SCOPES)).min(1),
  // `001-001`; none means every issue point the creator may use.
  issuePoints: z.array(z.string().regex(/^\d{3}-\d{3}$/)).default([]),
  // The last day it works, in Ecuador; null never expires.
  expiresOn: z.iso.date().nullable().default(null),
});
export type CreateApiKeyInput = z.input<typeof createApiKeyInput>;

// The key itself is returned here and nowhere else: only its hash is stored.
export async function createApiKey(
  ctx: ActorContext,
  db: Database,
  raw: CreateApiKeyInput,
): Promise<{ id: string; key: string }> {
  canManage(ctx);
  if (!ctx.userId) throw new DomainError('FORBIDDEN', 'A key cannot make keys');
  const createdBy = ctx.userId;
  const input = createApiKeyInput.parse(raw);
  const scopes = [...new Set(input.scopes)];
  // Never more than its creator has (ADR-068).
  const beyond = scopes.filter((scope) => !ctx.permissions.includes(scope));
  if (beyond.length > 0)
    throw new DomainError('API_KEY_SCOPE_NOT_ALLOWED', 'A key cannot hold more than its creator', {
      scopes: beyond,
    });
  if (input.expiresOn !== null && input.expiresOn < ecuadorDate(ctx.clock.now()))
    throw new DomainError('API_KEY_EXPIRY_PAST', 'A key cannot expire before today');

  return db.withTenant({ tenantId: ctx.tenantId }, async ({ db: tx }) => {
    const { apiKeys, issuePoints, branches, tenants } = schema;
    const now = ctx.clock.now();
    // Before go-live the real company can't issue, so only its twin gets keys (FR-ONB-5).
    if (ctx.tenantMode === 'PRODUCTION') {
      const [tenant] = await tx
        .select({ liveAt: tenants.liveAt })
        .from(tenants)
        .where(eq(tenants.id, ctx.tenantId));
      if (!tenant?.liveAt)
        throw new DomainError('API_KEY_NOT_LIVE', 'Live keys come after going live');
    }
    const [active] = await tx
      .select({ n: count() })
      .from(apiKeys)
      .where(
        and(isNull(apiKeys.revokedAt), or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, now))),
      );
    requireWithinLimit(ctx.entitlements, 'API_KEYS_MAX', active?.n ?? 0);

    let issuePointIds: string[] | null = null;
    if (input.issuePoints.length > 0) {
      const wanted = [...new Set(input.issuePoints)];
      const found = await tx
        .select({ id: issuePoints.id, branch: branches.code, point: issuePoints.code })
        .from(issuePoints)
        .innerJoin(branches, eq(branches.id, issuePoints.branchId))
        .where(eq(issuePoints.active, true));
      const byCode = new Map(found.map((row) => [`${row.branch}-${row.point}`, row.id]));
      const missing = wanted.filter((code) => !byCode.has(code));
      if (missing.length > 0)
        throw new DomainError('ISSUE_POINT_NOT_FOUND', 'No such issue point', { codes: missing });
      issuePointIds = wanted.map((code) => byCode.get(code)!);
    }
    // A creator limited to some issue points gives a key no more than those (FR-ROLE-2).
    if (ctx.issuePointIds) {
      if (issuePointIds === null) issuePointIds = [...ctx.issuePointIds];
      else if (issuePointIds.some((id) => !ctx.issuePointIds!.includes(id)))
        throw new DomainError('ISSUE_POINT_FORBIDDEN', 'Not one of your issue points');
    }

    const key = newKey(ctx.tenantMode);
    const [row] = await tx
      .insert(apiKeys)
      .values({
        tenantId: ctx.tenantId,
        name: input.name,
        prefix: key.slice(0, 12),
        hash: hashApiKey(key),
        scopes,
        issuePointIds,
        createdBy,
        expiresAt: input.expiresOn ? endOfEcuadorDay(input.expiresOn) : null,
      })
      .returning({ id: apiKeys.id });
    await recordAudit(tx, {
      tenantId: ctx.tenantId,
      actorUserId: createdBy,
      action: 'api_key.created',
      details: { label: input.name, prefix: key.slice(0, 12), scopes },
    });
    return { id: row!.id, key };
  });
}

export const revokeApiKeyInput = z.object({ id: z.uuid() });

// Takes effect on the next request: keys are looked up every time, never cached.
export async function revokeApiKey(
  ctx: ActorContext,
  db: Database,
  raw: z.input<typeof revokeApiKeyInput>,
): Promise<void> {
  canManage(ctx);
  if (!ctx.userId) throw new DomainError('FORBIDDEN', 'A key cannot revoke keys');
  const revokedBy = ctx.userId;
  const { id } = revokeApiKeyInput.parse(raw);
  await db.withTenant({ tenantId: ctx.tenantId }, async ({ db: tx }) => {
    const { apiKeys } = schema;
    const [row] = await tx
      .update(apiKeys)
      .set({ revokedAt: ctx.clock.now(), revokedBy })
      .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
      .returning({ name: apiKeys.name, prefix: apiKeys.prefix });
    if (!row) throw new DomainError('API_KEY_NOT_FOUND', 'No such active key');
    await recordAudit(tx, {
      tenantId: ctx.tenantId,
      actorUserId: revokedBy,
      action: 'api_key.revoked',
      details: { label: row.name, prefix: row.prefix },
    });
  });
}

// The actor for an API request, or null for a key that is malformed, unknown, revoked or expired.
// The company comes from the key; the rest is read in that company, as a member's is.
export async function resolveApiKey(
  db: Database,
  key: string,
  clock: Clock,
): Promise<ActorContext | null> {
  if (!API_KEY_FORMAT.test(key)) return null;
  const found = await db.findApiKey(hashApiKey(key));
  if (!found) return null;
  return db.withTenant({ tenantId: found.tenantId }, async ({ db: tx }) => {
    const { apiKeys, tenants } = schema;
    const now = clock.now();
    const [row] = await tx
      .select({
        prefix: apiKeys.prefix,
        scopes: apiKeys.scopes,
        issuePointIds: apiKeys.issuePointIds,
        lastUsedAt: apiKeys.lastUsedAt,
        expiresAt: apiKeys.expiresAt,
        mode: tenants.mode,
        status: tenants.status,
      })
      .from(apiKeys)
      .innerJoin(tenants, eq(tenants.id, apiKeys.tenantId))
      .where(eq(apiKeys.id, found.keyId));
    // The lookup checks expiry by the database's clock; the caller's is the one core decides by.
    if (!row || (row.expiresAt && row.expiresAt <= now)) return null;
    // A live key only for the real company, a test key only for its twin.
    if (row.prefix.startsWith('cpk_live_') !== (row.mode === 'PRODUCTION')) return null;
    if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() >= LAST_USED_EVERY_MS)
      await tx.update(apiKeys).set({ lastUsedAt: now }).where(eq(apiKeys.id, found.keyId));
    const state = await subscriptionState(tx, found.tenantId, now);
    return {
      tenantId: found.tenantId,
      tenantMode: row.mode,
      apiKeyId: found.keyId,
      // Only what the API serves, whatever was stored.
      permissions: row.scopes.filter((scope) =>
        (API_KEY_SCOPES as readonly string[]).includes(scope),
      ),
      issuePointIds: row.issuePointIds,
      entitlements: await loadEntitlements(tx, found.tenantId, now, state),
      standing:
        row.status === 'SUSPENDED'
          ? 'SUSPENDED'
          : state.status === 'PAST_DUE'
            ? 'PAST_DUE'
            : 'GOOD',
      clock,
    };
  });
}

export type ApiKeySummary = {
  company: { id: string; ruc: string; legalName: string; tradeName: string | null; live: boolean };
  key: {
    id: string;
    name: string;
    prefix: string;
    scopes: string[];
    expiresAt: Date | null;
  };
  // The active issue points the key may use, with the ids the document list filters by and the
  // document types each issues (turned on per point in Configuración, ADR-039).
  issuePoints: { id: string; code: string; branchName: string; documentTypes: string[] }[];
};

// The active issue points the actor may use (a key's, or a member's restriction), with the
// document types each issues.
function pointsFor(ctx: ActorContext, tx: Tx['db']): Promise<ApiKeySummary['issuePoints']> {
  const { branches, issuePoints } = schema;
  return tx
    .select({
      id: issuePoints.id,
      code: sql<string>`${branches.code} || '-' || ${issuePoints.code}`,
      branchName: branches.name,
      documentTypes: sql<string[]>`array(
        SELECT t.document_type FROM ${schema.issuePointDocumentTypes} t
        WHERE t.issue_point_id = ${issuePoints.id} AND t.active ORDER BY t.document_type)`,
    })
    .from(issuePoints)
    .innerJoin(branches, eq(branches.id, issuePoints.branchId))
    .where(
      and(
        eq(issuePoints.active, true),
        ctx.issuePointIds ? inArray(issuePoints.id, [...ctx.issuePointIds]) : undefined,
      ),
    )
    .orderBy(branches.code, issuePoints.code);
}

// The same for any actor, a person through an assistant included (ADR-074).
export async function usableIssuePoints(
  ctx: ActorContext,
  db: Database,
): Promise<ApiKeySummary['issuePoints']> {
  return db.withTenant({ tenantId: ctx.tenantId }, ({ db: tx }) => pointsFor(ctx, tx));
}

// Who a request is, for the API's /v1/me: the company, the key and where it may issue.
export async function apiKeySummary(ctx: ActorContext, db: Database): Promise<ApiKeySummary> {
  if (!ctx.apiKeyId) throw new DomainError('FORBIDDEN', 'Only an API key has a key to describe');
  const keyId = ctx.apiKeyId;
  const { apiKeys, tenants } = schema;
  return db.withTenant({ tenantId: ctx.tenantId }, async ({ db: tx }) => {
    const [row] = await tx
      .select({
        id: apiKeys.id,
        name: apiKeys.name,
        prefix: apiKeys.prefix,
        expiresAt: apiKeys.expiresAt,
        ruc: tenants.ruc,
        legalName: tenants.legalName,
        tradeName: tenants.tradeName,
      })
      .from(apiKeys)
      .innerJoin(tenants, eq(tenants.id, apiKeys.tenantId))
      .where(eq(apiKeys.id, keyId));
    if (!row) throw new DomainError('NOT_FOUND', 'API key not found');
    const points = await pointsFor(ctx, tx);
    return {
      company: {
        id: ctx.tenantId,
        ruc: row.ruc,
        legalName: row.legalName,
        tradeName: row.tradeName,
        live: ctx.tenantMode === 'PRODUCTION',
      },
      key: {
        id: row.id,
        name: row.name,
        prefix: row.prefix,
        scopes: [...ctx.permissions],
        expiresAt: row.expiresAt,
      },
      issuePoints: points,
    };
  });
}
