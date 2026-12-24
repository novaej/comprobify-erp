import 'server-only';
import { randomUUID } from 'node:crypto';
import { withLogContext } from '@comprobify/config/logger';
import {
  authenticateApiKey,
  postgresRateLimiter,
  problem,
  problemOf,
  recordApiRequest,
  systemClock,
  type ActorContext,
  type Problem,
  type RateDecision,
} from '@comprobify/core';
import type { Database } from '@comprobify/db';
import { getRuntime } from './runtime';

// ADR-067: what every /v1 endpoint does around its one core call. The key in, the plan's API and
// the rate limit checked, errors as RFC 7807, one `api.request` line and the key's daily count
// out. Bearer keys only: no cookie is read, so no CSRF and no CORS.

export type ApiCall<P> = {
  ctx: ActorContext;
  db: Database;
  // The query string as plain values; the core schema parses them.
  query: Record<string, string>;
  params: P;
};

const BEARER = /^Bearer\s+(\S+)$/i;

const send = (body: unknown, status: number, headers: Headers) => {
  headers.set('Cache-Control', 'no-store');
  if (status >= 400) headers.set('Content-Type', 'application/problem+json');
  return Response.json(body, { status, headers });
};

function rateHeaders(headers: Headers, decision: RateDecision) {
  if (decision.limit === null) return;
  headers.set('RateLimit-Limit', String(decision.limit));
  headers.set('RateLimit-Remaining', String(decision.remaining));
  headers.set('RateLimit-Reset', String(decision.resetSeconds));
}

// `route` is the pattern, `GET /v1/documents/{id}`: what the log line names, never the path's values.
export function apiGet<P = Record<string, never>>(
  route: string,
  handler: (call: ApiCall<P>) => Promise<unknown>,
) {
  return async (request: Request, context: { params: Promise<P> }): Promise<Response> => {
    const requestId = randomUUID();
    return withLogContext({ traceId: requestId }, async () => {
      const { db, logger } = await getRuntime();
      const started = performance.now();
      const headers = new Headers({ 'x-request-id': requestId });
      let ctx: ActorContext | null = null;
      let status = 500;
      let failure: unknown;
      const refuse = (body: Problem) => {
        status = body.status;
        return send(body, body.status, headers);
      };
      try {
        const key = BEARER.exec(request.headers.get('authorization') ?? '')?.[1];
        if (!key) {
          headers.set('WWW-Authenticate', 'Bearer');
          return refuse(problem('UNAUTHENTICATED', 'Send the key as Authorization: Bearer <key>'));
        }
        ctx = await authenticateApiKey(db, key, systemClock);
        if (!ctx) {
          headers.set('WWW-Authenticate', 'Bearer error="invalid_token"');
          return refuse(problem('UNAUTHENTICATED', 'The key is unknown, revoked or expired'));
        }
        const decision = await postgresRateLimiter(db).take(ctx);
        rateHeaders(headers, decision);
        if (!decision.allowed) {
          headers.set('Retry-After', String(decision.resetSeconds));
          return refuse(problem('RATE_LIMITED', 'Too many requests this minute'));
        }
        const query = Object.fromEntries(new URL(request.url).searchParams);
        const body = await handler({ ctx, db, query, params: await context.params });
        status = 200;
        return send(body, 200, headers);
      } catch (error) {
        const known = problemOf(error);
        if (known) return refuse(known);
        failure = error;
        return refuse(problem('INTERNAL', `Something failed on our side; quote ${requestId}`));
      } finally {
        const fields = {
          event: 'api.request',
          route,
          httpStatus: status,
          durationMs: Math.round(performance.now() - started),
          ...(ctx ? { tenantId: ctx.tenantId, apiKeyId: ctx.apiKeyId } : {}),
        } as const;
        if (failure) logger.error(`${route} failed`, { ...fields, err: failure });
        else logger.info(`${route} ${status}`, fields);
        // The count is for the page, not the answer: losing one never fails the request.
        if (ctx)
          await recordApiRequest(ctx, db, status).catch((err: unknown) =>
            logger.error('API usage not counted', { ...fields, err }),
          );
      }
    });
  };
}

// A /v1 path with no endpoint: a problem, never the app's HTML 404.
export function apiNotFound(): Response {
  return send(problem('ROUTE_NOT_FOUND', 'No such endpoint'), 404, new Headers());
}
