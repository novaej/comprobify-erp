# The load test

Milestone 10's load test on staging, for the owner (ADR-053). It checks NFR-PERF-1 (pages and invoice creation) and NFR-PERF-3 (a 10,000-invoice batch beside another company), and measures signing on the droplet for ADR-013.

**Before you start:**
- Staging runs the latest `main`.
- Its `RUNTIME_ENV` has `SRI_MOCK_MODE=true` (on the droplet: `grep SRI_MOCK_MODE /opt/comprobify/app.env`). The command refuses to run otherwise, so no batch reaches SRI's test service. If you change it, run **Deploy to staging** before you go on.
- It also has `EMAIL_PROVIDER=none`, so nothing is emailed while the load runs. The seed turns off the load account's emails too, but a deploy midway leaves other notices queued, and Mailgun disables an account that sends past its limit (ADR-055).
- You know the super admin's email: it grants the load companies their features.

## On the droplet

```bash
ssh -i ~/.ssh/comprobify_staging cpfydeploy3s@<droplet IP>
cd /opt/comprobify
alias perf='docker compose run --rm worker node --import tsx src/perf.ts'
```

`docker compose` reads the released image and the limits from `.env`, which the deploy writes.

1. **Signing**, a minute: `perf signing`.
2. **Seed**, about an hour for 50,000 invoices. Run it detached, so it survives the SSH session:
   ```bash
   docker compose run -d --name perf-seed worker node --import tsx src/perf.ts seed --super-admin <your email>
   docker logs -f perf-seed
   ```
   It prints the rate every 1,000 invoices and ends with `Seeded`. Stopped halfway, it carries on from where it was when run again. Then remove the container: `docker rm perf-seed`.
3. **Pages**, 5 minutes: `perf pages`. It waits until the worker has sent everything the seed made, then prints a table per page and `PERF PAGES RESULTS`. The last line is `NFR-PERF-1: met` or `NOT met`.
   - In another SSH session, `docker stats` shows the web's and worker's CPU while it runs.
   - `--users 40` doubles the load, for a look past the target.
   The figures are a baseline for sizing, not a gate the launch waits on (ADR-053).
4. **Bulk**, about three hours, so detached again:
   ```bash
   docker compose run -d --name perf-bulk worker node --import tsx src/perf.ts bulk
   docker logs -f perf-bulk
   ```
   It prints the batch's counts every minute, then `PERF BULK RESULTS` and `NFR-PERF-3: met` or `NOT met`. Remove it after: `docker rm perf-bulk`.
5. **Record the output** below: `signing` also in ADR-013, `pages` in ADR-053, `bulk` in ADR-026, whose bulk caps it informs.

The load companies are **Carga Grande S.A.** and **Carga Pequeña S.A.**, owned by `carga@example.com`. Their rows stay on staging, which is deleted at the cutover.

## Results

| Date | Run | Size | Result |
|---|---|---|---|
| 2026-11-29 | `signing` | 1, 20 and 200 lines | About 15, 21 and 30 ms an invoice, the XSD check most of it (ADR-013) |
| 2026-12-02 | `pages --users 1` | 50,000 invoices | p50 220–360 ms a page, receivables 780 ms; p95 up to 1.3 s (ADR-053) |
| 2026-12-02 | `pages` | 50,000 invoices, 20 users | 4.1 pages a second, the web at 63–85% of the one vCPU; p95 4.9–7.9 s, as pages wait for the CPU. A baseline: launch is one company (ADR-053) |
| 2026-12-04 | `pages` | 50,000 invoices, 20 users | 4.15 pages a second, within noise of the run before after the web's query-builder fix; p50 3.1–3.8 s, receivables 5.2 s. Invoices beside them 183 ms p50, 488 ms p95 (ADR-053) |
| 2026-12-04 | `bulk` | 10,000 invoices beside 20 single ones | All authorized in 85 minutes, 1.97 a second. Single invoices p95 20.5 s alone, 22.4 s beside: ratio 1.09, NFR-PERF-3 met. Caps unchanged (ADR-026) |
