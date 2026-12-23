# ADR-064: Notifications and activity pruned after their periods

## Status
Accepted

## Date
2026-12-23

## Context

Two things a company accumulates had no end. In-app notifications only matter for a while, yet ADR-038 left them for later, "on the same pattern". The activity log (ADR-041) was kept for the tax period as one block, although half of it is not about the documents at all: sign-ins, members, settings, the certificate, the plan and its payments. That half is personal data about the company's users, and keeping it seven years is more than any dispute about who did what needs. The legal texts, still drafts, should say the real periods before anyone accepts them.

The app role has no `DELETE` on application tables (rule 12), and that stays.

## Decision

**The periods live in `RETENTION`:** notifications 180 days; the activity log's ACCOUNT category 2 years, its OPERATIONS category 7, the tax period of the documents it backs. `docs/legal/retention.md` tables them, and the Privacy Policy states them.

**Each table pair has one function that deletes, and only past its period.** `app_prune_notifications(cutoff, limit)` deletes a company's notifications with their receipts, then the platform's; `app_prune_audit_events(category, cutoff, limit)` deletes one category's events. Both are `SECURITY DEFINER`, owned by the owner role, executable only by the app and system roles, and only in system context, like `app_reset_twin` (ADR-043). Each refuses a cutoff more recent than its period, measured on the database's clock, so a bug in the caller can't delete newer rows.

**The ACCOUNT actions are written into the audit function from TypeScript** (`auditPruneFunctionBody`, rule 17), and a test compares the live function with it. OPERATIONS is everything not listed as ACCOUNT, so an action missing from the list is kept seven years, never two.

**The nightly `retention.prune` job runs both** after the raw SRI answers, in batches of 5,000, each in its own system transaction. Each logs one line when it deleted anything (`retention.notifications_pruned`, `retention.audit_pruned`).

## Consequences

- Rule 12 has three narrow exceptions now: twin reset and these two prunes, each a function the app can only call.
- A new audit action belongs to a category in `audit.ts`; an ACCOUNT one also needs a migration that recreates the function, which the test demands.
- A notification's dedupe key goes with it, so an event older than 180 days could be told again. None of the watches looks that far back.
- What was deleted stays in the backups for their 7 days.

## Alternatives considered

- **A `DELETE` grant with a policy that limits it by age:** a policy-denied delete quietly matches nothing (CLAUDE.md mistake 29), and the grant would be on the table for any code path.
- **Keeping the whole activity log seven years:** simpler, but holds sign-ins and member changes far longer than they're useful, against the LOPDP's minimization.
- **The category passed as a list of actions by the caller:** the database could not tell an operations action from an account one, and a wrong list would delete within the tax period.
