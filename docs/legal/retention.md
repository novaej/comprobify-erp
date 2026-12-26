# Retention periods

What the system keeps and for how long. The code reads each period it prunes by from one place, `RETENTION` in `packages/core/src/kernel/retention.ts`. The legal texts follow this table (Privacy Policy, section 8; DPA, section 8): a change here is a change there, in the same piece of work. The periods marked *to confirm* wait for the accountant.

| What | Kept | Pruned by | Notes |
|---|---|---|---|
| The document, its signed and authorized XML, the authorization number and date | The tax period: 7 years, the longer of Código Tributario art. 55's (Reglamento de Comprobantes de Venta, art. 41; *to confirm*) | Not pruned | The legally required record. A voided document is marked, never removed |
| A document's timeline and one summary row per SRI exchange (call, outcome, messages) | The tax period | Not pruned | ADR-038 |
| The raw copy of SRI's answer (`sri_exchanges.raw`) | 90 days (`RETENTION.sriRawDays`) | `retention.prune`, nightly: clears the column, keeps the row | A technical duplicate, used only for support |
| The company's activity log, ACCOUNT category (sign-ins, members, settings, certificate, plan and payments) | 2 years (`RETENTION.auditYears.account`) | `retention.prune`, nightly, through `app_prune_audit_events` | Says that a personal field changed, never its new value (ADR-041, ADR-064) |
| The company's activity log, OPERATIONS category (documents, stock, orders, receivables, catalogs) | The tax period: 7 years (`RETENTION.auditYears.operations`) | `retention.prune`, nightly, through `app_prune_audit_events` | It backs the documents, so it lasts as long as they do |
| Payments, their proofs, card attempts and Comprobify's invoices to the company | With the payment history: the tax and accounting periods | Not pruned | A company removing a proof only hides it from its own view. Payphone's payer email, phone and id are dropped before storing |
| Clients, providers, products and other operation data | While the account is active | Not pruned | Deactivated, never deleted. A person's data in a client or provider not on an authorized document is anonymized on request, through support |
| The company's API keys: name, first 12 characters, a SHA-256 of the key, permissions, issue points, who made and revoked each, when last used | While the account is active, revoked ones too | Not pruned | The key itself is never stored (ADR-068) |
| Each API key's requests a day: how many were answered, refused and failed | 2 years (`RETENTION.apiUsageYears`) | `retention.prune`, nightly, through `app_prune_api_key_usage` | No path, query or body is kept; the log line of each request follows the logs' own retention (ADR-071) |
| What a POST to the API with an Idempotency-Key answered: the answer and a hash of the request | 24 hours (`RETENTION.apiIdempotencyHours`) | `retention.prune`, nightly, through `app_prune_api_idempotency` | So a retry gets the same answer (ADR-072). A document's own idempotency key lasts as long as the document |
| The company's webhook endpoints: URL, description, events, the signing secret (encrypted), who made each | While the account is active, removed ones too | Not pruned | Removing one hides it. The secret is encrypted like the certificate's key (ADR-069, ADR-073) |
| The webhook delivery log: each event's summary of the document, each delivery to an endpoint and each try's outcome, HTTP status and duration | 30 days (`RETENTION.webhookDays`) | `retention.prune`, nightly, through `app_prune_webhooks` | No buyer or line is in an event; the receiver's answer is never kept (ADR-073) |
| An assistant's grant: which person, assistant and company, and what it may do (read, or read and operate) | Until the person or an owner disconnects it | Not pruned; deleted when disconnected | Its tokens: one hour, and 30 days to renew; deleted by the daily identity prune a day after they end (ADR-074) |
| The assistants' registrations: name, site and where they return after sign-in | While they are used | Not pruned | Public data the assistant published or sent when registering |
| An assistant's previews of an operation, with the input it would run and what came of it | 30 days (`RETENTION.assistantConfirmationDays`) | `retention.prune`, nightly, through `app_prune_assistant_confirmations` | An invoice's preview holds its buyer and lines; what was done stays in the document and the activity log (ADR-074) |
| The test copy's data | Until the company resets it | `resetTwin`, on the company's request | The one hard delete (ADR-043) |
| User accounts | While the account is active, until a suppression request is met | Not pruned | |
| Sessions, with IP address and user agent | Their lifetime (7 days) and one day more | `identity.prune`, nightly | |
| Single-use tokens and remembered devices | Their expiry (remembered devices 30 days) and one day more | `identity.prune`, nightly | ADR-045 |
| Rate-limit counters, IP and email hashed | 1 day | `identity.prune`, nightly | |
| Acceptance of the legal texts, with IP address and user agent | With the acceptance | Not pruned | The evidence |
| In-app notifications, a company's and the platform's, with who read them | 180 days (`RETENTION.notificationDays`) | `retention.prune`, nightly, through `app_prune_notifications` | ADR-064 |
| Technical logs (no IP addresses) | 30 days at most | Better Stack, by the source's retention | Logs 3 days and their metrics 30 on the free plan (`review-notes.md`) |
| Error reports (no IP addresses) | 90 days at most | Sentry, by its plan's retention | IP storage off in Sentry (`review-notes.md`) |
| The company's email log: what each email said (HTML and text, single-use links masked) | 90 days (`RETENTION.emailBodyDays`) | `retention.prune`, nightly: clears the bodies, keeps the row | ADR-065 |
| The company's email log: recipient, subject, attachment names, outcome and delivery | 2 years (`RETENTION.emailLogYears`) | `retention.prune`, nightly, through `app_prune_email_log` | Read by owners and admins (`emails.read`). The platform's own emails (verification, reset, the operator's) are not stored |
| Mailgun's delivery records | Mailgun's own policy | Mailgun | |
| Database backups | 7 days, with point-in-time recovery | DigitalOcean | Anything deleted stays in them until they expire (`docs/guides/backups-and-restore.md`) |
