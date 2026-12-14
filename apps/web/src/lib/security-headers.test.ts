import { describe, expect, it } from 'vitest';
import { newNonce, pagePolicy, SECURITY_HEADERS } from './security-headers';

describe('pagePolicy (ADR-058)', () => {
  it('keeps the base policy and runs only scripts with the nonce', () => {
    expect(pagePolicy('abc', false)).toBe(
      "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; script-src 'self' 'nonce-abc' 'strict-dynamic'",
    );
  });

  it('allows eval in development only', () => {
    expect(pagePolicy('abc', true)).toContain("'unsafe-eval'");
    expect(pagePolicy('abc', false)).not.toContain('unsafe-eval');
  });

  it('builds the policy of the other responses from the same base', () => {
    const base = SECURITY_HEADERS.find((header) => header.key === 'Content-Security-Policy');
    expect(pagePolicy('abc', false).startsWith(`${base?.value}; `)).toBe(true);
  });
});

describe('newNonce', () => {
  it('is 16 random bytes in base64, new each time', () => {
    const nonce = newNonce();
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(newNonce()).not.toBe(nonce);
  });
});
