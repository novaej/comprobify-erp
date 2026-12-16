# Next Steps

Open work only: nothing finished stays here. Remove a step in the change that finishes it, and a milestone when its gate passes; `CHANGELOG.md` and git keep the history. Requirements and gates are in [docs/PRD.md](docs/PRD.md), section 15.

## Milestone 10

What is left, in two steps; the gate is in PRD section 15. Everything but the legal pages is the owner's.

**Go live for the operator's own company.** Sign-up stays closed, so placeholder prices and unapproved legal texts are never shown (ADR-059).

- [ ] Owner: the production cluster, `production-plan`, `production-infra` and `production` Environments with their tokens (`docs/deployment-reference.md`), `PRODUCTION_INFRA_ENABLED=true`, production's `.env` with `SIGN_UP_OPEN=false` saved in your own copy beside staging's, then the cutover (`docs/deployment.md`, "Cutover"); delete the staging cluster.
- [ ] Data migration on production: `pnpm import:legacy` (ADR-049) from the final dumps, dry run then `--commit`, its reconciliation clean, then checked in the app (`docs/guides/legacy-import.md`), before the first release. Staging's import is done and checked; keep the dumps, the old `ENCRYPTION_KEY` and the `legacy_*_check` databases until then.
- [ ] Owner: right after production's import, factura 001-001-000000037, issued with SRI's free system: `pnpm import:sri-invoice --ruc 1715824775001 --access-key 0112202601171582477500120010010000000376366910511 --as japc.93@outlook.com`, dry run then `--commit`, against production's public database host (`docs/guides/legacy-import.md`, "A factura issued elsewhere"). Done on staging on 2026-12-16. Then Nueva factura offers 001-001-000000038.

**Open to other companies.**

- [ ] Owner, or a lawyer: approve the legal texts and answer the open questions in [docs/legal/review-notes.md](docs/legal/review-notes.md); then set `AGREEMENTS_ENABLED=true` and the operator details.
- [ ] Public legal pages (privacy policy, terms, DPA) in the `(marketing)` area, linked from the footer, once the legal texts are approved. Mailgun's request below asks for the privacy policy's address.
- [ ] Owner: ask Mailgun to lift the account's probation (100 emails an hour per domain). One 1,000-invoice batch emails 1,000 buyers' copies.
- [ ] Owner: the real prices, pack sizes and plan limits in place of the placeholders (platform area: Precios, Planes), the operator's bank account (`BANK_TRANSFER_*`) and Payphone's production credentials (ADR-027, ADR-033).
- [ ] Owner: then `SIGN_UP_OPEN=true` in production's `RUNTIME_ENV`, and deploy (ADR-059).

## After go-live

- **Owner, by 2027-03-14:** the next restore drill, on a fork of production (`docs/guides/backups-and-restore.md`), then every quarter.
- **Owner, with live email:** the Mailgun webhook for the buyer's copy (delivered, failed, complained), matched by the `document-id` variable each message carries (FR-DOC-11). Needs the Mailgun signing key and a public URL.
- **Owner:** the bulk caps (`BULK_LIMITS`: 50 per company, 150 overall) against SRI's real answer times. The staging run used the mock, so it measured our queues only: about 2 invoices a second for one company, with another company's invoices within 10% of their time alone (ADR-026).
- **Owner, once the previous system's `comprobify` repository is deleted:** rename this repository to `comprobify` (ADR-050); the image name follows `github.repository`.
- **Owner:** make `novaej/comprobify-erp` private. It stays public until the Terraform deploys are settled, because GitHub's free plan limits the permissions private repositories give the plan and apply workflows.
- **After the MVP:** update the legal texts for the retention periods Milestone 9 introduces; nothing is edited before then. What the texts must say: the document, its signed and authorized XML, the authorization number and date, its timeline and one summary row per SRI exchange are kept for the tax period (the legally required record, 7 years per the Reglamento de Comprobantes de Venta, art. 41, to be confirmed by the accountant); the raw copy of SRI's answer (`sri_exchanges.raw`) is kept 90 days, being a technical duplicate used only for support; payment proofs are named and kept with the payment history, and a company removing one only hides it from its own view; the activity log is kept for the tax period; in-app notifications are kept 180 days; technical logs with IP addresses stay at 3 days (open question 2 in `docs/legal/review-notes.md`); Mailgun's delivery records follow its own policy. The periods are defined once in `RETENTION` (core) and tabled in `docs/legal/retention.md`; the texts follow that table.

## Milestone 11+ (post-MVP)

- Reportes avanzados, coming soon until then and still in Empresa (ADR-011): decide what it adds over the basic reports, then make it available.
- Retención, liquidación de compra and received XML import.
- Public API, API keys, webhooks, MCP, OAuth, developer docs, Integración plans. With webhooks, a `WEBHOOKS_DISABLED` switch so a restored copy of real data never calls the real endpoints it holds (CLAUDE.md mistake 13). Before the old repositories are deleted, copy the public API documentation site's content from them into this repo.

## Waiting on something

- **When picomatch ships a fix:** remove the `auditConfig.ignoreGhsas` entry for GHSA-fc5q-39xc-vjpf from `pnpm-workspace.yaml` (ReDoS through extglobs; only build and file-watching tooling reaches it), and run `pnpm audit --prod --audit-level high`. Checked 2026-12-10: no patched release yet (4.0.7 is affected).
- **When English-speaking companies sign up:** the user guide in English, page for page under `apps/docs/en/guide/`, which today points to the Spanish one (ADR-057). Links from each screen to its own page of the guide can come one screen at a time.
- **When VitePress 2 is stable:** move the docs site to it. 1.6.4 holds vite 5.4 and esbuild 0.21, whose Dependabot alerts (dev server and Windows editor launch only) were dismissed as tolerable: the site is built to static files and the app never loads them.
- **When transport operators sign up:** the vehicle plate on their invoices, excluding taxis (Anexo 25, Ficha v2.33).
- **When a list grows:** keyset paging for the smaller lists still on OFFSET (sale and purchase orders, bulk batches, the catalog, the platform's log and notices), each in its turn (ADR-047).

## Not scheduled

Ideas and leftovers with no date. Each needs a decision before it's built.

- **Audit (ADR-041):** retention per category (`RETENTION`; nothing prunes the log today), and an operator's read of a company's operations log (the platform log records the lookup of SRI exchanges only).
- **Notifications:** prune in-app notifications older than 180 days, the other periodic duplicate in `docs/legal/retention.md`. It needs its own narrow exception on the pattern of ADR-038 and a `RETENTION` line.
- **Minimum stock per product,** so the dashboard's "low stock" (FR-REP-1) and the post-MVP stock-below-minimum notice (FR-NOT-2) mean below a threshold; today the dashboard lists stocked products with nothing available.
- **Reports:** retenciones issued and received in the tax summary (FR-REP-2) arrive with the document type; XLSX is not planned, since the CSV opens in Excel. The accountant's ZIP is built in memory, up to 65,535 files (no ZIP64): revisit if a month ever comes near it.
- **Bulk invoicing:** a CSV batch could also import the file as sale orders to invoice from the batch screen, on plans with Sales (`SALE_ORDERS`); today a CSV makes invoices directly. A CSV batch pays every invoice with one method; per-invoice payment columns are not offered.
- **Which company a sign-in opens** (with the branch selector below). Today a new session has no active company, so it opens the first by name (`chooseActiveOrganization`). Open the one the user last worked in instead (a `last_tenant_id` on the user, written by the switcher, and the same test-or-production side), and ask with a chooser only when there is none or it's no longer theirs (removed, or the company suspended). Someone with one company never sees the chooser. The chooser can carry the branch choice once the selector exists.
- **A branch selector** under the company switcher, stored on the session, with "Todas las sucursales" as an explicit choice. It sets defaults (the invoice form's issue point, the order forms' and stock screens' warehouse) and narrows the day-to-day lists and the dashboard; a banner says when one branch is chosen. It never narrows the tax summary or the accountant's export (the SRI declaration is per RUC); other reports stay company-wide unless a branch is picked in the report. A member whose issue points sit in one branch has it fixed; the twin keeps the choice by branch code. Needs its own ADR (documents and purchase orders derive their branch from the issue point and the warehouse; clients, products and providers are company-wide).
- **An email log** for the owner and admin (a new `emails.read` permission): an `email_log` table written by the one wrapped send path (ADR-037), one row per attempt with the company in use, recipient, subject, rendered HTML and text, template, outcome (`sent`, `logged`, `skipped`, `failed` with the error) and the document or order it concerns; a list with search, filters and sorting, and a detail page showing the email in a sandboxed frame. Settle first: retention (bodies hold personal data: a period in `RETENTION`, `docs/legal/retention.md` and a prune with its own narrow exception on the pattern of ADR-038); not storing, or masking the links of, single-use emails (password reset, verification, invitation); a status column ready for the Mailgun webhook's delivered, bounced and complained answers; no resend button in the first version. Needs its own ADR.
- **Guías de remisión:** one that leaves before its invoice (dispatch first), with the lines and quantities of the order, a shipped-so-far balance, and a way to tie the later invoice to it (ADR-023). Today only the first recipient is searchable by client, and the others take their invoice through the invoice search (ADR-017); the guía is not offered by plate catalogue or carrier directory.

## Open questions

See [docs/PRD.md](docs/PRD.md), section 17.
