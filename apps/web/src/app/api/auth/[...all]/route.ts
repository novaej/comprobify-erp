import { isDomainError } from '@comprobify/core';
import { corsPreflight, withCors } from '@/server/mcp';
import { clientIp } from '@/server/request';
import { getRuntime } from '@/server/runtime';

export const dynamic = 'force-dynamic';

// ADR-074: Better Auth's routes over HTTP, for assistants only. Sign-in, sign-up and the rest stay
// server actions with our own checks; consent and continue are called from our pages. Anything
// not listed here is a 404.
const ALLOWED: Record<string, 'GET' | 'POST'> = {
  '/api/auth/oauth2/authorize': 'GET',
  '/api/auth/oauth2/token': 'POST',
  '/api/auth/oauth2/register': 'POST',
  '/api/auth/oauth2/revoke': 'POST',
  '/api/auth/jwks': 'GET',
};

async function handle(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (ALLOWED[pathname] !== request.method) return new Response(null, { status: 404 });
  const { auth, rateLimiter } = await getRuntime();
  if (pathname === '/api/auth/oauth2/register') {
    const ip = clientIp(request.headers);
    try {
      if (ip) await rateLimiter.consume('oauth-register:ip', ip);
    } catch (error) {
      if (isDomainError(error) && error.code === 'RATE_LIMITED')
        return Response.json(
          { error: 'temporarily_unavailable', error_description: 'Too many registrations' },
          { status: 429 },
        );
      throw error;
    }
  }
  const response = await auth.handler(request);
  // Authorize is a page the browser navigates to; the rest are called from code (ADR-074).
  return pathname === '/api/auth/oauth2/authorize' ? response : withCors(response);
}

export const GET = handle;
export const POST = handle;

export function OPTIONS(request: Request): Response {
  const { pathname } = new URL(request.url);
  return pathname in ALLOWED && pathname !== '/api/auth/oauth2/authorize'
    ? corsPreflight()
    : new Response(null, { status: 404 });
}
