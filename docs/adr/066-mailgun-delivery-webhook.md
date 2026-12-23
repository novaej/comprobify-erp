# ADR-066: Mailgun's delivery webhook

## Status
Accepted

## Date
2026-12-23

## Context

The email log (ADR-065) records whether Mailgun took an email, not whether it arrived. FR-DOC-11 asks for delivery tracking of the buyer's copy: delivered, failed, complained. Mailgun reports each by posting to a webhook. This is the app's first public endpoint that accepts writes from outside, so how it trusts a request matters more than what it does with it.

## Decision

**One route, `POST /api/webhooks/mailgun`, on the app host.** It answers 404 unless `MAILGUN_WEBHOOK_SIGNING_KEY` is set, so an environment without it (local, a restored copy of real data) has no such endpoint. Bodies over 64 KB are refused before parsing.

**The signature is checked before anything touches the database.** Mailgun signs each event with HMAC-SHA256 of its timestamp and token under the domain's webhook signing key; we compare in constant time. A signature more than 24 hours from now is refused: Mailgun retries for about eight hours with the signature it first made, so a tighter window would refuse its own retries. A replay inside the window is harmless, because applying an event twice changes nothing (below). There is no rate limit: a request without the key costs one HMAC, and a database-backed limiter would cost more than what it protects.

**Three events are kept:** `delivered` → `DELIVERED`, `failed` with `permanent` severity → `BOUNCED`, `complained` → `COMPLAINED`. A temporary failure is Mailgun still trying; opens and clicks are not tracked.

**The row is found by the variables the message carried.** `withEmailLog` sends `email-id` and `tenant-id` with each company's email; Mailgun echoes them, inside the signed payload. The update runs in that company's context (`withTenant`), not system context, so a forged or mismatched tenant finds no row. An event without them (an account email, the operator's) is acknowledged and ignored.

**A status only moves forward**, by `EMAIL_DELIVERY_FROM`: none → any; `DELIVERED` → `COMPLAINED`. The rule is in the update's `WHERE`, so an event arriving late, out of order or twice is a no-op, with no read first. The trigger from ADR-065 already allows only delivery fields and body clearing to change.

**Answers follow Mailgun's retry rules:** 200 for applied and ignored, 401 for a bad signature, 406 for a body that will never parse (Mailgun stops retrying on 406). Each event is one `email.webhook` line with its outcome and company, never the body or the address.

**A document's page shows the newest buyer's copy's delivery** next to the buyer's email, linked to the email log for those who may read it. It is read through the email module (`documentEmailDelivery`), with an index on the document.

## Consequences

- The owner sets the key in production and registers the URL for the three events in Mailgun (NEXT_STEPS). If staging shares the sending domain, production's events also reach staging's URL and are ignored there, since the company isn't in its database.
- Emails sent before this release carry no `email-id`, so their events are ignored.
- A bounce is shown, not acted on: nothing tells the issuer by notification yet. If bounces turn out to matter, a notification type is the next step.

## Alternatives considered

- **Poll Mailgun's events API from a job.** More moving parts, a delay, and the API key in another place.
- **Match by Mailgun's message id.** It is only known from the send's response, which the provider discards; our own id is known before sending.
- **Record every event in its own table.** Nothing reads them; the row's latest status is what people ask about.
