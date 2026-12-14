// Sent with every response (PRD 9.3). No framing (clickjacking on the confirm dialogs), no
// plugins, no <base> rewrite. Pages add a script policy in the proxy (ADR-058).
const BASE_POLICY = "frame-ancestors 'none'; object-src 'none'; base-uri 'self'";

export const SECURITY_HEADERS = [
  { key: 'Content-Security-Policy', value: BASE_POLICY },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // Links in emails carry a token in the query; it never leaves in a Referer.
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  // Browsers honour it over HTTPS only, so local http is unaffected.
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
] as const;

export const NONCE_HEADER = 'x-nonce';

export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

// Only scripts carrying this request's nonce run, and what they load ('strict-dynamic'), so
// Payphone's widget brings its own without a list of its hosts. 'self' is for browsers without
// 'strict-dynamic'. React's dev build needs eval; the built app never does.
export function pagePolicy(nonce: string, dev: boolean): string {
  const script = ['script-src', "'self'", `'nonce-${nonce}'`, "'strict-dynamic'"];
  if (dev) script.push("'unsafe-eval'");
  return `${BASE_POLICY}; ${script.join(' ')}`;
}
