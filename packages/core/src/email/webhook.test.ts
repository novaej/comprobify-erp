import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { mailgunSignatureValid } from './webhook';

const KEY = 'key-0123456789abcdef';
const signed = (timestamp: string, token = 'a'.repeat(50)) => ({
  timestamp,
  token,
  signature: createHmac('sha256', KEY)
    .update(timestamp + token)
    .digest('hex'),
});

describe('mailgunSignatureValid', () => {
  const now = new Date('2026-12-23T15:00:00Z');
  const seconds = String(now.getTime() / 1000);

  it('accepts Mailgun’s HMAC of timestamp and token', () => {
    expect(mailgunSignatureValid(KEY, signed(seconds), now)).toBe(true);
  });

  it('refuses another key, a changed token, and a signature older than a day', () => {
    expect(mailgunSignatureValid('another-key-0123456', signed(seconds), now)).toBe(false);
    expect(mailgunSignatureValid(KEY, { ...signed(seconds), token: 'b'.repeat(50) }, now)).toBe(
      false,
    );
    const old = String(now.getTime() / 1000 - 25 * 3600);
    expect(mailgunSignatureValid(KEY, signed(old), now)).toBe(false);
    // Mailgun's retries, hours later, still pass.
    const retry = String(now.getTime() / 1000 - 8 * 3600);
    expect(mailgunSignatureValid(KEY, signed(retry), now)).toBe(true);
  });
});
