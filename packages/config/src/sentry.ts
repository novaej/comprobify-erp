// What Sentry may carry, the same in the browser, the web server and the worker (ADR-008). Links
// carry tokens in their query (invitations, password resets), so a URL keeps its path only
// (CLAUDE.md mistakes 5 and 6); cookies, headers and request bodies never leave. Typed by shape,
// so this package needs no Sentry of its own.

type Crumb = { data?: Record<string, unknown> };
type Event = { request?: { url?: string; method?: string }; breadcrumbs?: Crumb[] };

export const stripQuery = (url: string): string => url.replace(/[?#].*$/s, '');

// Sentry's HTTP breadcrumbs keep the query and fragment beside the URL, under these keys.
const QUERY_KEYS = ['url.query', 'url.fragment', 'http.query', 'http.fragment'];

export function scrubBreadcrumb<T extends Crumb>(crumb: T): T {
  if (!crumb.data) return crumb;
  const data = { ...crumb.data };
  for (const key of ['url', 'from', 'to'])
    if (typeof data[key] === 'string') data[key] = stripQuery(data[key]);
  for (const key of QUERY_KEYS) delete data[key];
  return { ...crumb, data };
}

export function scrubEvent<T extends Event>(event: T): T {
  if (event.request) {
    const { url, method } = event.request;
    event.request = { method, ...(url ? { url: stripQuery(url) } : {}) };
  }
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb);
  return event;
}

// Errors only. No tracing: its spans carry every request's headers, cookies and referer, and in
// the worker SQL and job data, which beforeSend never sees. No replay, and nothing about the
// person beyond what the error holds. The release is the commit the image was built from.
export const sentryOptions = (dsn: string, environment: string, release?: string) => ({
  dsn,
  environment,
  ...(release ? { release } : {}),
  sendDefaultPii: false,
  beforeSend: scrubEvent,
  beforeBreadcrumb: scrubBreadcrumb,
});
