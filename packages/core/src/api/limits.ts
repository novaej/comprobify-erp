import type { Database } from '@comprobify/db';
import { type ActorContext } from '../kernel';

// ADR-067: requests a minute, the company's shared by its keys, each key at most the same. A plan
// that doesn't set API_RATE_LIMIT gets this, never 0: a missing rate limit isn't a ban.
export const DEFAULT_API_RATE_LIMIT = 60;
const WINDOW_MS = 60_000;

export type RateDecision = {
  allowed: boolean;
  // Null: unlimited, and no headers to send.
  limit: number | null;
  remaining: number;
  // Seconds until the window starts again.
  resetSeconds: number;
};

// Behind an interface so a second web instance can count in Redis instead (PRD 9.2).
// `subject` is what is limited besides the company: the key by default, or an assistant's grant
// on the MCP server (ADR-074).
export type ApiRateLimiter = {
  take: (ctx: ActorContext, subject?: string) => Promise<RateDecision>;
};

export function apiRateLimit(ctx: ActorContext): number | null {
  const limits = ctx.entitlements.limits;
  return 'API_RATE_LIMIT' in limits ? (limits.API_RATE_LIMIT ?? null) : DEFAULT_API_RATE_LIMIT;
}

// A fixed window a minute, counted in an unlogged table: one row the company and one the key,
// rewritten in place, so it never grows. A refused request counts too.
export function postgresRateLimiter(db: Database): ApiRateLimiter {
  return {
    async take(ctx, subject) {
      const limit = apiRateLimit(ctx);
      const now = ctx.clock.now().getTime();
      const start = now - (now % WINDOW_MS);
      const resetSeconds = Math.ceil((start + WINDOW_MS - now) / 1000);
      if (limit === null) return { allowed: true, limit, remaining: 0, resetSeconds };
      const subjects = [ctx.tenantId, subject ?? ctx.apiKeyId ?? ctx.tenantId];
      const { rows } = await db.withTenant({ tenantId: ctx.tenantId }, (tx) =>
        tx.executeSql<{ count: number }>(
          `INSERT INTO api_rate_windows (tenant_id, subject, window_start, count)
           SELECT $1, subject, $3, 1 FROM unnest($2::uuid[]) AS subject
           ON CONFLICT (tenant_id, subject) DO UPDATE SET
             count = CASE WHEN api_rate_windows.window_start = excluded.window_start
                          THEN api_rate_windows.count + 1 ELSE 1 END,
             window_start = excluded.window_start
           RETURNING count`,
          [ctx.tenantId, [...new Set(subjects)], new Date(start)],
        ),
      );
      const used = Math.max(...rows.map((row) => row.count));
      return {
        allowed: used <= limit,
        limit,
        remaining: Math.max(0, limit - used),
        resetSeconds,
      };
    },
  };
}
