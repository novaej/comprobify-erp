import 'server-only';
import { createMcpEndpoint, mcpResource, postgresRateLimiter, systemClock } from '@comprobify/core';
import { getRuntime } from './runtime';

// On globalThis: Next bundles routes separately, and the SDK's handler should be one a process.
const holder = globalThis as { comprobifyMcp?: Promise<(request: Request) => Promise<Response>> };

export function mcpEndpoint(): Promise<(request: Request) => Promise<Response>> {
  holder.comprobifyMcp ??= getRuntime().then(({ db, auth, logger, env, issueDeps, sri, jobs }) =>
    createMcpEndpoint({
      db,
      auth,
      limiter: postgresRateLimiter(db),
      logger,
      clock: systemClock,
      resource: mcpResource(env.APP_URL, env.API_URL ?? null),
      actions: { issue: issueDeps, void: { sri, jobs } },
    }),
  );
  return holder.comprobifyMcp;
}

// Browser-based MCP clients (MCP Inspector, web apps) call the server and its discovery and token
// endpoints from a page (ADR-074). Bearer tokens and public PKCE clients only, never cookies, so
// any origin may, and no credentials are allowed.
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers':
    'Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id, Last-Event-ID',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id, Retry-After',
  'Access-Control-Max-Age': '86400',
};

export function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(CORS)) headers.set(name, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export const corsPreflight = () => new Response(null, { status: 204, headers: CORS });
