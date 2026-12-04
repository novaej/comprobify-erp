# ADR-053: The load test

## Status
Accepted

## Date
2026-11-29

## Context

Milestone 10's gate needs a load test that meets NFR-PERF-1 and NFR-PERF-3 (PRD section 15):
- NFR-PERF-1: p95 page server time under 300 ms for lists and detail pages, and p95 invoice creation under 800 ms, signing included and SRI excluded.
- NFR-PERF-3: a 10,000-invoice batch must not raise another company's p95 single invoice by more than 2×.

`pnpm test:bulk-gate` proved NFR-PERF-3 locally at 1,000 items, with an in-process worker (ADR-026). Neither figure had been measured on the production droplet size (1 vCPU, 2 GB), nor with a company's history at the size PRD 9.1 assumes.

Questions the PRD leaves open: where the load comes from, at what size, against which SRI, and with whose data.

## Decision

**One operator command, `perf`, from the worker's image on the droplet.** It is `pnpm perf` locally, and `docker compose run --rm worker node --import tsx src/perf.ts` on staging, like `rotate-cert-key`. It has four parts:
- **`seed`** gives the load test its own account (`carga@example.com`) and two companies, Carga Grande and Carga Pequeña, each with the features the measured pages need, granted by the named super admin. Carga Grande's test copy gets a history of invoices, 50,000 by default, made through `createInvoice` and sent by the real worker. Both copies get 2,000 clients and 500 products. Run again, it carries on from what is there.
- **`pages`** signs in through Better Auth and puts the session on Carga Grande's test copy. Users (20 by default) then fetch the list and detail pages from the web on the droplet's own network, one every 0.5 to 1.5 seconds, for 5 minutes. Beside them it creates an invoice every 2 seconds. It prints p50 and p95 per page, and the invoice creation times.
- **`bulk`** times 20 single invoices in Carga Pequeña, from creation to authorization, with nothing else running. Then it starts a 10,000-row CSV batch in Carga Grande and times 20 more beside it, as the gate does.
- **`signing`** is `bench:signing` without vitest, which the image leaves out.

**The test copies, so the measure is the app's and nothing else.** A test copy has no quota and its ambiente is always 1. The command refuses `APP_ENV=production`, and refuses anything but `SRI_MOCK_MODE=true`: a 10,000-invoice batch must never reach SRI's test service. With the mock, the bulk figures measure our queues, not SRI. Staging is deleted at the cutover (`docs/deployment.md`), and its rows with it, so nothing is cleaned up.

**At the size of one large company.** PRD 9.1 sizes the system at 300,000 documents a month over 1,000 companies. That is about 7,000 a company in two years, and a large one has several times that. Lists and reports are read per company through indexes that lead with `tenant_id` (NFR-PERF-5), so one company's history is what a page's cost depends on, not the table's total. 50,000 invoices in one company covers the large case.

All of them carry today's date, since the issue date is the transmission day. So the dashboard and this month's reports read the whole history as one month. That is a harsher case than any real month.

**Measured past Cloudflare and Caddy, on the same droplet.** The users fetch `http://web:3000` from the stack's network. The figure is then the server's time, as NFR-PERF-1 means it, not the internet's.

The load generator shares the one vCPU with the web and the worker, so the figures are slightly pessimistic. Invoice creation is timed in the command itself, through the same core function the web's server action calls.

`docs/guides/load-test.md` is the procedure, with the results.

**What the first runs found and changed.** Local runs on the E2E database:
- **pg-boss capped every queue at 2.5 jobs a second.** Each worker took one job, then waited the 2-second poll, so the handlers' speed didn't matter. That is about 9,000 invoices an hour, below PRD 9.1's peak of 20,000. Workers now fetch again at once while a backlog is waiting (ADR-005).
- **The receivables read loaded every authorized invoice whole,** signed and authorized XML included. It also passed their ids as separate parameters, which Postgres refuses past 65,535, so the page would have failed at that size. It now reads the columns a balance needs and passes the ids as one array (ADR-024).
- **The receivables page rendered every open invoice.** At 10,000 that was 3 seconds of rendering a request, and the web's one process made every other page wait behind it: with 10 users, every page's p95 was 2.5 to 3.4 seconds. It now shows 50 at a time (ADR-024).

On staging, the seed then ran out of the cluster's 22 connections: no pool had a size, so each process could open 20. Each process now has its share (ADR-054).

The first staging `pages` run, at 50,000 invoices, missed NFR-PERF-1 by a long way: page p95 was 12 to 22 seconds with 20 users, and 300 ms to 2.8 seconds with one. The RLS policy's `OR` made every query that left the tenant to it read every company's rows, with a plpgsql check per row. It is now an equality, with system context as its own role (ADR-056). The receivables page loaded every authorized invoice into the web; Postgres now works out the balances (ADR-024).

After that, on staging with 50,000 invoices:
- **One user:** p50 220–360 ms a page, receivables 780 ms. A database round trip is 1.7 ms on the private network, and the sign-in page, which reads nothing, takes 77 ms. The rest is the shell's 25 or so trips per page and rendering on the shared vCPU.
- **20 users:** 4.1 pages a second, against the 2 before the RLS fix. The web used 63–85% of the one vCPU, so the droplet's CPU is the limit, at about 200 ms of web CPU a page. The users ask for about 20 a second, so pages waited in line for 3 to 8 seconds.

The web then built a Drizzle instance, walking the whole schema, for every transaction: a tenth of its CPU. It keeps one per pooled connection now, and the actor reads the subscription once, for about 12% less CPU a page locally. On staging the 20-user run after it served 4.15 pages a second, within noise of the 4.1 before, with p50 3.1–3.8 s (receivables 5.2 s) and invoice creation at 183 ms p50, 488 ms p95. The vCPU is still the limit, and the load generator takes part of it.

**Bulk, on staging** (2026-12-04): the 10,000-invoice batch finished in 85 minutes, all authorized, at 1.97 invoices a second. Another company's single invoices took 20.5 s at p95 alone and 22.4 s beside it, a ratio of 1.09: NFR-PERF-3 is met. The caps stay as they are (ADR-026).

**The figures are a baseline, not a gate the launch waits on.** The owner's decision: production starts with the owner's company alone, and more companies may come later, with no date. 20 users clicking every second is PRD 9.1's two-year peak, which one vCPU can't serve, and sizing for it now would cost far more than the launch needs. The figures say what a vCPU serves (about 4 pages a second today), and PRD 9.2's path applies when real load calls for it: a larger droplet first, then the worker on its own.

After the three, locally (Apple M3 Pro) with 10,000 invoices and 10 users for a minute: the worst page p95 was 216 ms (the dashboard), receivables 202 ms, and invoice creation 37 ms at p95. The staging run is the one the gate counts.

## Consequences

### Positive
- The gate is measured on the production size, with the image that will run there.
- The command can be run again after a change, at any size.
- Nothing it does can reach SRI, a buyer or a payment.

### Negative
- The mock answers at once, so the bulk run measures our side only. What SRI itself accepts sets the bulk caps later, from production's own figures (ADR-026).
- One process both drives the load and shares the CPU it measures.
- The seeded history all falls in one month.

### Alternatives considered
- **k6 or another HTTP load tool from outside.** It would measure Cloudflare and the network too. It also needs a session made outside the app, and can't time invoice creation apart from SRI.
- **A separate load-test droplet and database.** It costs another cluster and measures a copy rather than staging, which is the production rehearsal.
- **Seeding with SQL.** It's faster, but it skips the pipeline (numbering, XML, signing) whose rows the pages read, and rule 13 and the module boundaries apply to scripts too.
