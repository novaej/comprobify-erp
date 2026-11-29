// Sent with every response (PRD 9.3). The CSP holds what can't break a page: no framing
// (clickjacking on the confirm dialogs), no plugins, no <base> rewrite. Scripts aren't limited
// yet: Payphone's widget loads its own, seen only with a real card (docs/security-review.md, 4).
export const SECURITY_HEADERS = [
  {
    key: 'Content-Security-Policy',
    value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
  },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // Links in emails carry a token in the query; it never leaves in a Referer.
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  // Browsers honour it over HTTPS only, so local http is unaffected.
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
] as const;
