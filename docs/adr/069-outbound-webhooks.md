# ADR-069: Outbound webhooks

## Status
Accepted

## Date
2026-12-23

## Context

An integrator that issues through the API (ADR-067) needs to know when SRI answers without polling. The PRD asks for HMAC-signed webhooks with retries and a delivery log, including `DOCUMENT_REISSUED`, gated by the `WEBHOOKS` feature and `WEBHOOK_ENDPOINTS_MAX`. A webhook is the app calling an address a company typed, so it is also the app's first request to an arbitrary host. And a restored copy of real data must never call the real endpoints it holds (mistake 13).

## Decision

**Endpoints per company, the twin's apart.** `webhook_endpoints`: URL, the events it wants, a signing secret, active or not. The secret (`whsec_` and 32 random bytes) is shown once and stored encrypted with the certificate key and its key id (ADR-052), since signing needs it back. Rotating it keeps the old one valid for 24 hours, and both signatures are sent meanwhile.

**Events, v1:** `document.authorized`, `document.not_authorized`, `document.returned`, `document.voided`, `document.reissued`, `document.email_delivered`, `document.email_bounced`, `batch.completed`. Each payload is small: `{ id, type, createdAt, data }`, where `data` is the document's summary (id, access key, number, status, external reference, totals) and the client fetches more with its key. Names are stable; adding an event is not a breaking change.

**Written with the change, sent after.** The event row (`webhook_events`) and one `webhooks.deliver` job per subscribed endpoint are written in the transaction that made the change (rule 10). The SRI handlers, the void and the reissue already own those transactions.

**Signed with the Standard Webhooks scheme**: `webhook-id`, `webhook-timestamp` and `webhook-signature: v1,<base64 HMAC-SHA256 of id.timestamp.body>`. It has libraries in every language and its own replay guard. Delivery is at least once and unordered; the id is how a receiver drops duplicates.

**Retries over a day.** A delivery waits 10 seconds for a `2xx`; anything else is retried after 1 minute, 5, 30, 2 hours, 6 and 12, then marked failed. An endpoint that has failed everything for three days is switched off, and the company's owners and admins are told (a new notification type). The company can send a test event, see each delivery and send one again.

**The delivery log** keeps, per attempt, the event, endpoint, HTTP status, duration and outcome; never the response body. Kept 30 days, pruned nightly; `docs/legal/retention.md` gets a row, as the privacy policy already promises "el registro de sus entregas".

**The URL is guarded against reaching inside.** HTTPS only, port 443; at send time the host's addresses are resolved and any private, loopback, link-local or metadata range refuses the delivery, and the connection goes to the address that was checked (no second lookup to rebind). No redirects followed.

**`WEBHOOKS_DISABLED`**, a worker setting, stops every delivery: a restored copy of real data sets it, as it sets the email redirect (`docs/guides/backups-and-restore.md`). Deliveries wait instead of failing, so switching it back off sends them.

**Logged as `webhook.delivery`** per attempt: outcome, HTTP status, duration and company; never the URL's path or query, or the payload (ADR-060).

## Consequences

- A queue (`webhooks.deliver`) in the registry and migrate step; retries are pg-boss's, with the schedule above.
- Two tables and an encrypted secret per endpoint; certificate key rotation (`pnpm rotate:cert-key`) re-encrypts them too.
- The SRI handlers grow one call each, inside transactions they already have.
- The email-log events come from the Mailgun webhook (ADR-066), so a delivered buyer's copy can reach the integrator.

## Alternatives considered

- **The old system's `X-Comprobify-Signature` scheme.** Ours alone; Standard Webhooks gives integrators verified libraries.
- **Full documents in the payload.** Larger, holds personal data in more places, and goes stale; a summary and a fetch is safer.
- **Sending from the web after commit.** Loses the event if the process dies between commit and send; the queue makes it durable.
