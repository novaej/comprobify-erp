# Log events

Every log line has an `event`: one of the names below, and no other. The list lives in code (`LOG_EVENTS` in `packages/config/src/log-events.ts`), where the logger's type accepts only these names, so a misspelt event fails the typecheck instead of quietly becoming one that no search or alert matches. A test holds this table to the same names and levels (ADR-061).

Search them in Better Stack by the `event` field. Each line also carries the allow-listed fields that apply: `tenantId`, `jobId`, `accessKey`, `reason`, `durationMs`, and for a call to an outside service `operation`, `outcome`, `httpStatus` and `host` (ADR-060). Times are Ecuador time.

## Following one action

Every line written inside a job carries the job's ids, added by the log context without any code passing them (ADR-062):

- `traceId`: the action the work started from. A web request's id when a request queued it, the same id for every job those jobs queue in turn, or a scheduled job's own id.
- `jobId` and `queue`: the job that wrote the line.
- `tenantId`: the company, when the job is for one.

To see everything one action caused, such as issuing an invoice, search its `traceId`. You'll find the send to SRI, the authorization, the buyer's email, and each call each made. The request's id is the `x-request-id` header of its response, and Sentry tags the web's errors with it as `request_id` and the worker's as `trace_id`.

## Adding one

Add the name to `LOG_EVENTS` with its levels and when it is written, and a row here, in the same change. The name is `<area>.<what happened>`, in the past tense or as a noun (`documents.reissued`, `sri.call`). A call to an outside service is one `<service>.call` line from its client.

## The events

| Event | Level | Logged when |
|---|---|---|
| `web.started` | `info` | The web process is up and its database checked. |
| `web.health_failed` | `error` | `/health` could not reach the database or the job queue. |
| `worker.started` | `info` | The worker is up with its handlers registered. |
| `worker.stopped` | `info` | The worker stopped, at a deploy or shutdown. |
| `db.migrated` | `info` | The migrate step applied the migrations. |
| `db.pool_error` | `error` | An idle database connection failed and was dropped. |
| `db.system_context` | `debug` | A query ran in system context, with its reason (ADR-060). |
| `catalog.synced` | `info` | The migrate step added feature keys or modules to the plan catalog. |
| `prices.seeded` | `info` | The migrate step gave placeholder prices to what had none. |
| `plans.defaulted` | `info` | The migrate step put companies without a plan on Gratis. |
| `email_templates.seeded` | `info` | The migrate step stored email templates that were missing. |
| `agreements.published` | `info` | The migrate step published a changed legal text. |
| `jobs.reindexed` | `info` | The migrate step rebuilt a bloated pg-boss index. |
| `jobs.reindex_failed` | `warn` | A pg-boss index could not be rebuilt; the next deploy tries again. |
| `jobs.heartbeat` | `info` | Every 5 minutes while the worker runs: no line for a while means the worker is down. |
| `jobs.failed` | `error` | A job threw; pg-boss retries it if it has tries left. |
| `jobs.error` | `error` | The job queue itself reported an error. |
| `jobs.warning` | `warn` | The job queue warned, such as a slow query or bloat. |
| `sri.call` | `info`, `warn` | Each call to SRI; `warn` when SRI gave no usable answer. |
| `sri.mock` | `warn` | The worker started with the mock SRI: nothing goes to SRI. |
| `payphone.call` | `info`, `warn` | Each confirm sent to Payphone; `warn` with no answer or a 5xx. |
| `email.call` | `info`, `warn` | Each email handed to the provider; `warn` when it failed. |
| `email.sent` | `info` | A platform email (sign-up, reset, notice) was handed over, with its template. |
| `email.logged` | `info` | Local only: the email written to the log instead of sent. |
| `email.off` | `warn` | The worker started with email off: nothing is sent. |
| `email.redirected` | `warn` | The worker started sending every email to one test address. |
| `documents.sequential_taken` | `error` | SRI says the document’s number is already registered (code 45). |
| `documents.authorization_overdue` | `warn` | Every 15 minutes, a company has documents with no SRI answer 24 hours after reception. |
| `documents.reissued` | `info` | A document was re-issued with today’s date. |
| `documents.reissue_date_changed` | `warn` | A re-issue was skipped: the confirmed date is no longer today. |
| `documents.reissue_skipped_month` | `warn` | A re-issue was skipped: it would move the document into another month. |
| `documents.emailed` | `info` | The buyer’s copy was sent. |
| `documents.email_skipped` | `info` | The buyer’s copy was not sent: email is off. |
| `retention.sri_raw_cleared` | `info` | At 03:30, when it cleared SRI’s raw answers past their retention. |
| `bulk.item_failed` | `info` | One invoice of a batch was refused, with the reason’s code. |
| `bulk.batch_completed` | `info` | A batch finished every item. |
| `bulk.items_requeued` | `warn` | Batch items that lost their job were queued again. |
| `purchasing.emailed` | `info` | A purchase order was emailed to its provider. |
| `purchasing.email_skipped` | `info` | A purchase order was not emailed: email is off. |
| `inventory.verified` | `info` | At 02:45, the stock check ran, with how many levels drifted. |
| `inventory.drift` | `error` | A stock level differs from the sum of its ledger. |
| `billing.daily` | `info` | At 06:00, the billing day ran, with what it did. |
| `billing.daily_failed` | `error` | The billing day failed for one company; the others went on. |
| `billing.reprice_failed` | `error` | Re-pricing an open payment for a new IVA rate failed. |
| `payphone.unreachable` | `warn` | A card return could not confirm with Payphone; the sweep asks again. |
| `payphone.reconciled` | `info` | The card sweep, every 5 minutes, settled or applied something. |
| `payphone.reconcile_failed` | `error` | The card sweep could not settle one attempt. |
| `payphone.apply_failed` | `error` | An approved card charge could not be applied to its payment. |
| `payphone.amount_mismatch` | `error` | Payphone confirmed a different amount than was charged. |
| `payphone.duplicate` | `error` | A second approved charge for a paid payment: refund it by hand. |
| `payphone.id_lost` | `error` | Payphone’s transaction id could not be kept on its attempt. |
| `identity.rate_limited` | `warn` | A rate limit refused an attempt, with the kind of limit (ADR-060). |
| `identity.pruned` | `info` | At 03:15, the prune of expired sessions, tokens and rate-limit hits. |
| `notifications.certificates_watched` | `info` | At 07:00, the certificate watch told members of expiring certificates. |
| `notifications.quota_watched` | `info` | The quota watch, every 15 minutes, told members their quota runs low. |

## Alerts worth setting

In Better Stack, on the production source:

| Alert when | Search | Why |
|---|---|---|
| No line for 15 minutes | `event:jobs.heartbeat` | The worker is down: nothing is sent to SRI, emailed or billed |
| 3 or more in 10 minutes | `event:sri.call` and `outcome:UNREACHABLE` | SRI is down or unreachable ([runbook](../runbooks/sri-outage.md)) |
| Any | `event:jobs.failed` | A job threw ([runbook](../runbooks/failed-jobs.md)) |
| Any | `event:documents.authorization_overdue` | Documents stuck at SRI ([runbook](../runbooks/overdue-authorizations.md)) |
| Any | `event:inventory.drift` | Stock differs from its ledger ([runbook](../runbooks/stock-drift.md)) |
| Any | `event:billing.daily_failed` | A company's billing day failed |
| Any | `event:payphone.duplicate`, `event:payphone.amount_mismatch`, `event:payphone.apply_failed` | Card money needs a person ([runbook](../runbooks/payphone-paid-nothing-happened.md)) |
| Any | `event:email.call` and `outcome:FAILED` | Mailgun refused an email |
| 20 or more in 10 minutes | `event:identity.rate_limited` | Someone may be guessing passwords |
| Any | `event:web.health_failed` or `event:db.pool_error` | The database is unreachable |
