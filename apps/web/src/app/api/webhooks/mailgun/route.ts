import { recordMailgunEventWithWebhooks, systemClock } from '@comprobify/core';
import { getRuntime } from '@/server/runtime';

export const dynamic = 'force-dynamic';

// An event is a few KB; anything far larger is not Mailgun's.
const MAX_BYTES = 64 * 1024;

// ADR-066: Mailgun's delivery events for the email log (FR-DOC-11). The signature is checked
// before anything touches the database. Mailgun retries anything but 2xx and 406, so a body that
// will never be accepted gets 406, and a bad signature 401 (it may be someone else's request).
export async function POST(request: Request): Promise<Response> {
  const { env, db, jobs, logger } = await getRuntime();
  if (!env.MAILGUN_WEBHOOK_SIGNING_KEY) return new Response(null, { status: 404 });
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BYTES)
    return new Response(null, { status: 413 });
  const text = await request.text();
  if (text.length > MAX_BYTES) return new Response(null, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  // A buyer's copy delivered or bounced is also an event for the company's webhooks (ADR-069).
  const outcome = await recordMailgunEventWithWebhooks(
    { db, jobs, clock: systemClock, logger },
    env.MAILGUN_WEBHOOK_SIGNING_KEY,
    body,
  );
  const status = outcome === 'REFUSED' ? 401 : outcome === 'INVALID' ? 406 : 200;
  return new Response(null, { status });
}
