import { isDevServer, loadHostEnv } from '@comprobify/config/env';
import createMiddleware from 'next-intl/middleware';
import { NextResponse, type NextRequest } from 'next/server';
import { routing } from './i18n/routing';
import { apiHostRefuses, hostRedirect, isApiPath } from './lib/hosts';
import { NONCE_HEADER, newNonce, pagePolicy } from './lib/security-headers';

export const REQUEST_ID_HEADER = 'x-request-id';

const intlMiddleware = createMiddleware(routing);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// What the proxy leaves alone once the hosts are checked: route handlers, health, assets.
const UNTOUCHED = /^\/(?:api|health|favicon\.ico|icon|.*\..*)/;
// Read once: the addresses don't change while the process runs (ADR-048).
const hosts = loadHostEnv();
const dev = isDevServer();

export function proxy(req: NextRequest) {
  const host = req.headers.get('host') ?? '';
  const { pathname } = req.nextUrl;
  // The API on its own host, and nowhere else (ADR-067).
  if (apiHostRefuses({ host, pathname }, hosts.apiUrl))
    return new NextResponse(null, { status: 404 });
  if (isApiPath(pathname) || UNTOUCHED.test(pathname)) return NextResponse.next();
  // The public pages on the landing host, the app on its own (ADR-048).
  const moved = hostRedirect({ host, pathname, search: req.nextUrl.search }, hosts);
  if (moved) return NextResponse.redirect(moved, 308);
  // Keep an id set by the edge proxy, but only if it is a UUID: it lands in logs.
  const incoming = req.headers.get(REQUEST_ID_HEADER);
  const requestId = incoming && UUID.test(incoming) ? incoming : crypto.randomUUID();
  // Set before next-intl clones the headers, so the page sees it too.
  req.headers.set(REQUEST_ID_HEADER, requestId);
  // Next reads the nonce from the request's policy and puts it on its own scripts (ADR-058).
  const nonce = newNonce();
  const policy = pagePolicy(nonce, dev);
  req.headers.set(NONCE_HEADER, nonce);
  req.headers.set('content-security-policy', policy);
  const response = intlMiddleware(req);
  response.headers.set(REQUEST_ID_HEADER, requestId);
  response.headers.set('content-security-policy', policy);
  return response;
}

// Every path but Next's own files, so the API host can refuse what isn't the API.
export const config = {
  matcher: ['/((?!_next/static|_next/image).*)'],
};
