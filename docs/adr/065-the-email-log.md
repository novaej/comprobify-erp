# ADR-065: The email log

## Status
Accepted

## Date
2026-12-23

## Context

Comprobify sends email for a company: notices to its members, invitations, the buyer's copy of each authorized document (FR-DOC-11), and purchase orders to providers. When a buyer says the invoice never arrived, or an owner asks whether a notice went out, nobody can answer. The worker's log has one `email.call` line per email (ADR-060), but by design it holds no address, subject or company, and Better Stack keeps it three days. A document's timeline says it was emailed; nothing else does.

The answer belongs to the company, in the app, for as long as such a question comes up. It holds personal data (addresses, names, amounts, what a member was told), so it needs a period and a way to end, like the notifications and the activity log (ADR-064). Mailgun's webhook (delivered, bounced, complained) comes next and needs a row to write to.

## Decision

**One table, `email_log`, a row per attempt to send an email for a company.** It holds the kind (a template from `EMAIL_TEMPLATES`, or `documentCopy` and `purchaseOrder`, the company's own two), recipient, subject, the HTML and text as sent, the attachments' file names (never the files), the outcome (`SENT`, `LOGGED`, `SKIPPED`, `FAILED` with the provider client's message, a status, never the provider's body), the document or purchase order it concerns, and a delivery status with its time for the webhook. It is a tenant table with forced RLS; the twin has its own, and a twin reset keeps it, as it keeps the activity log. No foreign keys, for that reason.

**Written in one place: `withEmailLog`, the outermost layer around the provider** in the worker (ADR-037's one wrapped path). A message for a company carries a `log` tag (its tenant, kind and related record); the platform's own emails (verification, password reset, notices to the operator, template tests) carry none and are not logged here, since they belong to no company. `email.send` jobs carry the tenant when there is one. The wrapper records what the app asked to send, so on staging the row shows the intended recipient and no banner. A row that can't be written is a warning (`email.log_failed`), never a failed job: the email has gone, and a retry would send it again.

**Its id is made before the send** (`uuidv7()` in the kernel, monotonic within a process so rows sort as made) and goes to Mailgun as the `email-id` variable, which its webhook echoes.

**Single-use links are masked in what is stored.** Any `token=` value in the text or HTML becomes `••••••`; the provider gets the real link. An invitation stored whole would let anyone who reads the log join in the invitee's place. Verification and password reset have no company and are never stored.

**A row only loses its body or gains a delivery status.** A trigger (`app_protect_email_log`) raises on any other change (mistake 29). Bodies are cleared after `RETENTION.emailBodyDays` (90) by the nightly `retention.prune` job, an update the trigger allows; rows are deleted after `RETENTION.emailLogYears` (2) through `app_prune_email_log(cutoff, limit)`, on ADR-064's pattern: `SECURITY DEFINER`, system context only, refusing a cutoff inside the period by the database's clock.

**Owners and admins read it, through a new `emails.read` permission.** Accountants and viewers don't: the log holds every member's and buyer's address and what they were told. The **Correos enviados** screen lists them (search by recipient or subject, filter by outcome, kind and dates, newest first by id, keyset paging) and shows one in a sandboxed frame with no scripts, as the template editor's preview does.

**No resend button in this version.** The buyer's copy already has one on the document; anything else would resend from a stored body that may have been masked or cleared.

## Consequences

- Rule 12 has four exceptions now: twin reset and three prunes.
- Each place that sends a company's email has to tag it; an untagged one is silently left out. The three call sites are `email.send` (with `tenantId`), the buyer's copy, and the purchase order.
- The privacy policy, the DPA and `docs/legal/retention.md` name the log and its periods.
- Mailgun's webhook (next) writes `delivery_status` and `delivery_at` onto the row its `email-id` names.

## Alternatives considered

- **Read Mailgun's own logs.** Kept for days on the plan in use, outside the app, and nothing for local or email-off.
- **Store the rendered bodies only for the company's own two kinds.** The notices are where "did it go out?" comes up most.
- **Log the platform's emails too, in a platform table.** Useful for support, but verification and reset hold live tokens, and the `email.call` line already says whether one went. Left for when support needs it.
