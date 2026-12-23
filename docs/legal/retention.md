# Retention periods

What the system keeps and for how long. The code reads each period it prunes by from one place, `RETENTION` in `packages/core/src/kernel/retention.ts`. The legal texts follow this table (Privacy Policy, section 8; DPA, section 8): a change here is a change there, in the same piece of work. The periods marked *to confirm* wait for the accountant.

| What | Kept | Pruned by | Notes |
|---|---|---|---|
| The document, its signed and authorized XML, the authorization number and date | The tax period: 7 years, the longer of Código Tributario art. 55's (Reglamento de Comprobantes de Venta, art. 41; *to confirm*) | Not pruned | The legally required record. A voided document is marked, never removed |
| A document's timeline and one summary row per SRI exchange (call, outcome, messages) | The tax period | Not pruned | ADR-038 |
| The raw copy of SRI's answer (`sri_exchanges.raw`) | 90 days (`RETENTION.sriRawDays`) | `retention.prune`, nightly: clears the column, keeps the row | A technical duplicate, used only for support |
| The company's activity log | The tax period | Not pruned | Says that a personal field changed, never its new value |
| Payments, their proofs, card attempts and Comprobify's invoices to the company | With the payment history: the tax and accounting periods | Not pruned | A company removing a proof only hides it from its own view. Payphone's payer email, phone and id are dropped before storing |
| Clients, providers, products and other operation data | While the account is active | Not pruned | Deactivated, never deleted. A person's data in a client or provider not on an authorized document is anonymized on request, through support |
| The test copy's data | Until the company resets it | `resetTwin`, on the company's request | The one hard delete (ADR-043) |
| User accounts | While the account is active, until a suppression request is met | Not pruned | |
| Sessions, with IP address and user agent | Their lifetime (7 days) and one day more | `identity.prune`, nightly | |
| Single-use tokens and remembered devices | Their expiry (remembered devices 30 days) and one day more | `identity.prune`, nightly | ADR-045 |
| Rate-limit counters, IP and email hashed | 1 day | `identity.prune`, nightly | |
| Acceptance of the legal texts, with IP address and user agent | With the acceptance | Not pruned | The evidence |
| In-app notifications | While the account is active (180 days planned) | Not built yet | Needs its own narrow exception. The texts say "while the account is active" until it ships |
| Technical logs (no IP addresses) | 30 days at most | Better Stack, by the source's retention | Open question 3 in `review-notes.md` |
| Error reports (no IP addresses) | 90 days at most | Sentry, by its retention | Open question 4 in `review-notes.md` |
| Mailgun's delivery records | Mailgun's own policy | Mailgun | |
| Database backups | 7 days, with point-in-time recovery | DigitalOcean | Anything deleted stays in them until they expire (`docs/guides/backups-and-restore.md`) |
