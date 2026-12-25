import { createHmac, timingSafeEqual } from 'node:crypto';

// ADR-069: Standard Webhooks (standardwebhooks.com). The receiver checks
// `webhook-signature` against HMAC-SHA256 of `id.timestamp.body`, keyed with the secret's bytes,
// and refuses an old timestamp, so a captured delivery can't be replayed later.

const keyOf = (secret: string) => Buffer.from(secret.replace(/^whsec_/, ''), 'base64');

export function signWebhook(secret: string, id: string, timestamp: number, body: string): string {
  const mac = createHmac('sha256', keyOf(secret)).update(`${id}.${timestamp}.${body}`).digest();
  return `v1,${mac.toString('base64')}`;
}

// The headers of one try. While an old secret still signs after a rotation, both signatures go,
// space-separated, and a receiver accepts either.
export function webhookHeaders(
  secrets: string[],
  id: string,
  timestamp: number,
  body: string,
): Record<string, string> {
  return {
    'content-type': 'application/json',
    'user-agent': 'Comprobify-Webhooks/1',
    'webhook-id': id,
    'webhook-timestamp': String(timestamp),
    'webhook-signature': secrets
      .map((secret) => signWebhook(secret, id, timestamp, body))
      .join(' '),
  };
}

// The receiver's side, for our tests and the docs' example: within five minutes, either signature.
export function verifyWebhook(
  secret: string,
  headers: Record<string, string>,
  body: string,
  now: Date,
): boolean {
  const id = headers['webhook-id'];
  const timestamp = Number(headers['webhook-timestamp']);
  if (!id || !Number.isInteger(timestamp)) return false;
  if (Math.abs(now.getTime() / 1000 - timestamp) > 300) return false;
  const expected = Buffer.from(signWebhook(secret, id, timestamp, body));
  return (headers['webhook-signature'] ?? '').split(' ').some((given) => {
    const candidate = Buffer.from(given);
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  });
}
