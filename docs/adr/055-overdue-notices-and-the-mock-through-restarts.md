# ADR-055: Overdue notices per company, and the mock SRI through restarts

## Status
Accepted

## Date
2026-12-01

## Context

FR-DOC-5 alerts when a document has no final answer 24 hours after `RECEIVED`. ADR-036 sent `DOCUMENT_OVERDUE` once per document, by email and in the app. That is right for one document, and wrong for a day SRI goes quiet: a company with 300 invoices waiting gets 300 emails in one pass, each saying the same thing.

Staging showed it. The mock SRI (ADR-014) kept what it had received in the worker's memory. A deploy restarted the worker while authorizations were behind, the mock forgot those documents, and the app read "unknown" as "still processing": they stayed `RECEIVED` for good. A day later the sweep sent 114 emails, one per document, and Mailgun disabled the account for sending past its limit.

## Decision

**One overdue notice per company and pass, with the count.** The 15-minute sweep marks every document past 24 hours, as before, so each is counted once and never again. It then tells each company once:
- one document: the notice links to it, as before;
- several: the notice says how many, names the first by number, and links to the list filtered to `RECEIVED`.

The type stays `DOCUMENT_OVERDUE`, with a `count` parameter. The in-app text uses a plural, the email states the count. The operator's log line is per company too, with the count in the message.

**A template whose placeholders change is republished.** The migrate step already seeds a template's text when none exists. Now it also publishes today's text as the next version when the version in use asks for a placeholder the template no longer gives, or lacks one it needs. Otherwise the stored `documentOverdue` (without `{count}`) would keep being sent. A super admin's edit that still fits is left alone. The notices already sent get `count` 1 by a migration.

**The worker's mock recalls what it received.** Asked about a key it doesn't hold, by the authorization or validity service, the mock looks up a `RECEIVED` document with that key and its signed XML (`receivedSignedXml`, system context), and holds it again, as SRI would. Not on reception, which sees every new document. The stranded documents are then authorized at their next hourly check.

**The load test sends no email.** `perf seed` turns off the email channel of every notice the load account can switch, and the guide runs it with `EMAIL_PROVIDER=none`.

## Consequences

### Positive
- A day of SRI's silence is one email per company, not one per document.
- Restarting the worker on the mock no longer strands documents.
- Changing a template's placeholders can't leave a stale text in use.

### Negative
- A company with several overdue documents sees which ones from the filtered list, not in the notice.
- A super admin's edit of a template whose placeholders change is replaced by today's text, and has to be made again.

### Alternatives considered
- **A new type, `DOCUMENTS_OVERDUE`, and its own template.** Both names are CHECK-constrained and the old ones would stay in the catalogue with rows behind them. A parameter on the existing type is smaller.
- **The grouped notices of `DOCUMENTS_AUTHORIZED` (ADR-036).** They gather one minute's events into one in-app notice, and have no email. The sweep already has every overdue document of a pass at hand.
- **Persisting the mock's state in its own table.** It would be a table only staging and local work use. The documents table already says what SRI received.
