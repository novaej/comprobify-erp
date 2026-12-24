import 'server-only';
import { randomUUID } from 'node:crypto';
import { withLogContext } from '@comprobify/config/logger';
import {
  API_KEY_FORMAT,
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
import { getRuntime, type Runtime } from './runtime';

// ADR-067: what every /v1 endpoint does around its one core call. The key in, the plan's API and
// the rate limit checked, errors as RFC 7807, one `api.request` line and the key's daily count
// out. Bearer keys only: no cookie is read, so no CSRF and no CORS.

export type ApiCall<P> = {
  ctx: ActorContext;
  db: Database;
  runtime: Runtime;
  // The query string as plain values; the core schema parses them.
  query: Record<string, string>;
  params: P;
  // A POST's JSON body, unparsed by any schema yet; undefined when it had none.
  body: unknown;
  // The Idempotency-Key header as sent, checked by core.
  idempotencyKey: string | null;
};

const BEARER = /^Bearer\s+(\S+)$/i;
// ADR-067: bodies up to 1 MB.
const MAX_BODY = 1024 * 1024;
const REPLY = Symbol('api reply');

// What a handler returns besides plain data (a 200): another status, or a file.
type Reply =
  | { [REPLY]: 'json'; status: number; body: unknown; headers: Record<string, string> }
  | { [REPLY]: 'file'; content: Buffer | string; type: string; filename: string };

export const reply = (
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Reply => ({ [REPLY]: 'json', status, body, headers });

export const fileReply = (file: {
  content: Buffer | string;
  type: string;
  filename: string;
}): Reply => ({ [REPLY]: 'file', ...file });

const isReply = (value: unknown): value is Reply =>
  typeof value === 'object' && value !== null && REPLY in value;

// The body as JSON, or a problem: too large, not JSON, or not declared as JSON.
async function readBody(request: Request): Promise<unknown> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY)
    throw new ApiRefusal(problem('BODY_TOO_LARGE', 'The body is over 1 MB'));
  const text = await request.text();
  if (text.length === 0) return undefined;
  if (text.length > MAX_BODY)
    throw new ApiRefusal(problem('BODY_TOO_LARGE', 'The body is over 1 MB'));
  if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json'))
    throw new ApiRefusal(problem('UNSUPPORTED_MEDIA_TYPE', 'Send the body as application/json'));
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiRefusal(problem('BODY_INVALID', 'The body is not valid JSON'));
  }
}

class ApiRefusal extends Error {
  constructor(readonly problem: Problem) {
    super(problem.code);
  }
}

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
export function apiRoute<P = Record<string, never>>(
  route: string,
  handler: (call: ApiCall<P>) => Promise<unknown>,
) {
  return async (request: Request, context: { params: Promise<P> }): Promise<Response> => {
    const requestId = randomUUID();
    return withLogContext({ traceId: requestId }, async () => {
      const runtime = await getRuntime();
      const { db, logger } = runtime;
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
        // Something that is no key of ours says so; a real-looking one never says which way it
        // failed, so a leaked key reveals nothing.
        if (!API_KEY_FORMAT.test(key)) {
          headers.set('WWW-Authenticate', 'Bearer error="invalid_token"');
          return refuse(
            problem(
              'UNAUTHENTICATED',
              'This is not a Comprobify API key: they start cpk_live_ or cpk_test_',
            ),
          );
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
        const body = request.method === 'GET' ? undefined : await readBody(request);
        const result = await handler({
          ctx,
          db,
          runtime,
          query,
          params: await context.params,
          body,
          idempotencyKey: request.headers.get('idempotency-key'),
        });
        if (!isReply(result)) {
          status = 200;
          return send(result, 200, headers);
        }
        if (result[REPLY] === 'file') {
          status = 200;
          headers.set('Cache-Control', 'no-store');
          headers.set('Content-Type', result.type);
          headers.set('Content-Disposition', `attachment; filename="${result.filename}"`);
          const content =
            typeof result.content === 'string' ? result.content : new Uint8Array(result.content);
          return new Response(content, { status, headers });
        }
        for (const [name, value] of Object.entries(result.headers)) headers.set(name, value);
        status = result.status;
        return send(result.body, result.status, headers);
      } catch (error) {
        if (error instanceof ApiRefusal) return refuse(error.problem);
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

export const apiGet = apiRoute;
export const apiPost = apiRoute;

// A /v1 path with no endpoint: a problem, never the app's HTML 404.
export function apiNotFound(): Response {
  return send(problem('ROUTE_NOT_FOUND', 'No such endpoint'), 404, new Headers());
}
