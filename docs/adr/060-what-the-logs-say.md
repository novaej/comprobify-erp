# ADR-060: What the logs say

## Status
Accepted. It amends ADR-008 (what is logged) and narrows CLAUDE.md rule 7 (system context is logged at `debug`).

## Date
2026-12-18

## Context

Production's logs reached Better Stack on 2026-12-18. Almost every line was `db.system_context`: about 96 places run a query in system context, many of them on every page load, and each wrote an `info` line. The lines that would answer "what went wrong around that time" were buried, and some were missing: nothing said when SRI was called, how long it took, or whether it answered. Payphone was logged only when something went wrong, and email per platform email but not per buyer's copy or purchase order.

The other tools already answer their own questions: Sentry the exceptions, the database the record of each document and company (the activity log, the document's timeline, SRI's answers), Cloudflare the traffic. Logs answer what the system was doing, and how long it took, around a moment.

## Decision

**Every call to an outside service is one line.** The client makes it, so no call is missed whatever path made it:

| Event | Where | Operation | Outcome |
|---|---|---|---|
| `sri.call` | `createSriClient` | `reception`, `authorization`, `validity` | SRI's status (`RECEIVED`, `RETURNED`, `AUTHORIZED`, `NOT_AUTHORIZED`, `PENDING`, …), or `UNREACHABLE`, `HTTP_ERROR`, `UNREADABLE` |
| `payphone.call` | `createPayphoneGateway` | `confirm` | `APPROVED`, `STATUS_<n>` (Payphone's other status codes), `HTTP_<n>` with no status, `UNREACHABLE` |
| `email.call` | `withCallLog`, the provider's outermost layer | `platform` or `documents` (who sends it) | `SENT`, `LOGGED`, `SKIPPED`, `FAILED` |

Each carries the duration and the host, the HTTP status when there was an answer, and for SRI the document's access key. A call with no usable answer is a `warn`, the rest `info`: an answer that refuses a document is SRI working, while no answer is what to alert on. The logger's allow-list gains `operation`, `outcome`, `httpStatus` and `host`, none of which can hold personal data.

**A rate-limit refusal is a line** (`identity.rate_limited`, `warn`), with the vector (`sign-in:email`, `sign-up:ip`, …) and never the key it counted: someone guessing passwords shows up, and neither the address nor the email does.

**`db.system_context` moves to `debug`.** It stays one setting away (`LOG_LEVEL=debug`) while investigating. The cross-company work worth a lasting trail, the super admin's, is in the platform activity log.

**What logs never carry**, as before (CLAUDE.md rule 21), and stated here because the question came up: headers, cookies, query strings, tokens, passwords, certificate data, and request or response bodies. Bodies hold passwords, certificate uploads, and buyers' names, identifications, addresses and emails. Logs go to a third party, outside row-level security and the retention table, so a body there would be personal data with no purpose. Where content matters it is in the database: the document, its XML, and SRI's raw answer for 90 days.

**The public API, when it is built (Milestone 11+), logs each request:** `api.request` with the method and the route pattern (never the raw URL), the status, the duration, the API key's id (never the key), the company, the request id the response returns, and whether an idempotency key replayed a stored answer; `api.rate_limited` when a key hits its limit. Per-key usage for billing and limits stays in the database.

## Consequences

- Better Stack can alert on patterns: `sri.call` with `outcome` `UNREACHABLE` several times in a few minutes, any `jobs.failed`, `billing.daily_failed`, `inventory.drift`, `email.call` `FAILED`, a burst of `identity.rate_limited`.
- A page load writes nothing at `info` unless it calls a service; the volume follows invoices and jobs, not visits.
- No HTTP access log in the app: Cloudflare shows the traffic, Sentry the errors, and an uptime check the outages. Next.js has no clean place to see a response's status, and a line per request would mostly repeat Cloudflare.
- A new outside service gets its line in its client, with the same fields.

## Alternatives considered

- **Removing the system-context line.** It is cheap at `debug`, and useful when a read is suspected of crossing companies.
- **Logging SRI calls in the send and authorize jobs.** The import script and the web's validity check call SRI too; the client is the one place every call passes.
- **Logging request bodies on errors only.** The errors are exactly where buyer data and passwords are most likely to sit (a rejected form). Sentry already gets the exception, with bodies scrubbed.
