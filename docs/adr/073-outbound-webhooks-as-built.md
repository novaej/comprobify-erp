# ADR-073: Outbound webhooks, as built

## Status
Accepted

## Date
2026-12-24

## Context

ADR-069 decided the outbound webhooks: endpoints per company, the v1 events, Standard Webhooks signing, retries over a day, the guard against reaching inside, `WEBHOOKS_DISABLED`, and a 30-day delivery log. Building them raised questions it leaves open:
- How many tables, and who schedules the retries?
- What does a test event look like, and what is in each event's `data`?
- What does `WEBHOOKS_DISABLED` do to the queue?
- The email events come from the Mailgun webhook, in the `email` module, which may import only the kernel. Where does it call webhooks from?
- Who manages endpoints, and what does switching one off do to deliveries on their way?

This records the answers. ADR-069 stands as written, except where this says otherwise.

## Decision

**Four tables, not two.** All tenant-owned, with forced RLS:
- `webhook_endpoints`: URL, description, events, the secret and the previous one with its last moment, active, why it is off (`MANUAL` or `FAILING`), since when it fails, `removed_at`. Removing hides it and frees its place in `WEBHOOK_ENDPOINTS_MAX`; it is never deleted.
- `webhook_events`: the type and the `data`, written once. The app can't update it.
- `webhook_deliveries`: one event to one endpoint. Status (`PENDING`, `DELIVERED`, `FAILED`, `CANCELLED`), tries, next try, last outcome and HTTP status.
- `webhook_attempts`: one row per try, with outcome, HTTP status and duration. The app can't update it.

The URL check is in a CHECK too (`https://`, at most 2,000 characters), and the events in a CHECK generated from the TypeScript list (rule 17).

**The handler schedules each retry.** ADR-069 said retries are pg-boss's; they aren't. pg-boss's own retries can't follow a calendar of 1 minute to 12 hours. The `webhooks.deliver` handler tries once:
- **A `2xx`** marks the delivery delivered.
- **Anything else** records the try and enqueues the next one with `startAfter`, until the seventh fails.

pg-boss retries only a handler that crashed (twice, a minute apart). The handler is idempotent: it locks the delivery, and does nothing unless it is `PENDING`. The request goes out between two transactions, so no lock is held while the receiver takes its 10 seconds.

**Three days of failing switches an endpoint off.** `failing_since` is set by the first failure and cleared by any delivery. A failure three days after it switches the endpoint off (`FAILING`). In that same transaction:
- the activity log records `webhook_endpoint.disabled` with no person as actor;
- owners and admins (`webhooks.manage`) get the new `WEBHOOK_DISABLED` notification, in the app and by email unless they turned those off;
- a `webhook.endpoint_disabled` line is logged.

Switching it back on clears `failing_since`, so the three days start again.

**Switched off means nothing more is sent.** Switching an endpoint off or removing it, by hand or after three days of failures, marks its pending deliveries `CANCELLED` in the same transaction, so its page never shows a next try that won't happen. The queued jobs still run, find nothing pending and stop; one already past that check when the endpoint went off is caught by the handler, which cancels a delivery whose endpoint is off. Switching back on does not send what was cancelled; a resend does.

**The test event** is `webhook.test`, with `data` `{ "message": "Comprobify webhook test" }`. It goes to the one endpoint, signed and retried like any other. It is never a type an endpoint subscribes to.

**A resend** is a new delivery of the same event, so it has the same `webhook-id` and a receiver that has it already drops it. It needs the endpoint on and the last delivery finished.

**`data`, per event:**
- A document's events: `id`, `type` (SRI's code), `number`, `accessKey`, `status`, `issueDate`, `total` (a decimal string), `externalReference`.
- `document.reissued` adds `previousAccessKey`.
- The two email events add `emailAt`.
- `batch.completed`: `id` and `totalItems`.

No buyer, no lines: the integrator reads the rest with its key (ADR-069).

**An event is written only when someone will get it.** That needs an active endpoint subscribed to the type, and the plan's `WEBHOOKS`. Otherwise nothing is written, so a company without webhooks pays nothing for them.

**`WEBHOOKS_DISABLED` leaves the queue unworked.** With it set, the worker registers no `webhooks.deliver` handler and logs `webhooks.disabled` once at start. Events and deliveries are still written, and their jobs wait. pg-boss deletes a job not started within its retention, 14 days by default. A delivery left waiting longer stays `PENDING` and is never sent, which a restored copy wants.

**The Mailgun bridge lives in `documents`.** `recordMailgunEvent` takes an optional `onDocumentCopy`, called in its transaction when the email was a buyer's copy. `documents/webhooks.ts` wraps it with one that emits `document.email_delivered` or `document.email_bounced`; a complaint emits nothing. `email` still imports only the kernel, and the route calls the wrapper.

**Who manages them:** a new `webhooks.manage` permission, for owners and admins. Only a person manages endpoints, never an API key. Creating, changing, rotating, switching off or on and removing are in the activity log (ACCOUNT). The log names an endpoint by its description or its host, never its path or query, which can hold a token.

**The screens:**
- **Integraciones** lists the endpoints beside the API keys.
- **Each endpoint's page** has its actions and its deliveries, newest first, a page at a time (keyset, NFR-PERF-4). The page reads itself again while a delivery is on its way.

**Retention:** `app_prune_webhooks` deletes events older than 30 days with their deliveries and tries, in batches, from `retention.prune`. It refuses a cutoff newer than 30 days, and runs only in system context.

**Logged:** each try is one `webhook.delivery` line, with the host, company, outcome, HTTP status and duration. Never the path, query, headers or body.

## Consequences

- Certificate key rotation re-encrypts both secrets of each endpoint (ADR-052).
- A restored copy sets `WEBHOOKS_DISABLED=true` beside the email redirect (`docs/guides/backups-and-restore.md`, `docs/runbooks/restoring-a-copy.md`).
- `limitOf` is 0 for a missing limit, so a plan with the module needs `WEBHOOK_ENDPOINTS_MAX`, as it needs `API_KEYS_MAX`. The seed gives the Integración plans 5; production's plan editor needs it set.
- Every new event type is a new name in `WEBHOOK_EVENT_TYPES`, which regenerates the CHECK in a migration, plus its call in the transaction that causes it.

## Alternatives considered

- **pg-boss's retries with exponential backoff.** Its backoff doubles from one delay, which gives no 12-hour step, and a failed try wouldn't be a row the screen can show.
- **The delivery status in the event row.** One event goes to several endpoints, each with its own fate.
- **Emitting from `email` directly.** `email` would import `webhooks`, which imports `notifications`, which sends email: a cycle.
- **Holding the lock while sending.** A slow receiver would hold a row and a connection 10 seconds.
