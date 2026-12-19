# Failed jobs

## What you see

- **Trabajos** → **Trabajos fallidos** lists jobs that used up their retries, with their error.
- In **Colas**, a queue's **En espera** keeps growing, or its **Última ejecución** is far behind its **Programación**.
- Sentry has errors from the worker.
- Better Stack's **Worker heartbeat stopped** alert: no `jobs.heartbeat` line for 10 minutes, so the worker is down or can't run its schedules.

## What's happening

Every background task is a job in Postgres (pg-boss, ADR-005): sending to SRI, authorization checks, emails, the buyer's copy, bulk invoicing, billing, notifications, the nightly checks. A job that throws is retried by its queue's own limit and delay (`packages/core/src/jobs/registry.ts`); only when those run out is it **failed**. Every handler is idempotent (NFR-JOB-1): it re-reads the record and does only what is still due, so running a job again never does its work twice.

SRI's transport errors are not failures here: the SRI handlers retry them on their own calendar and finish normally. A failed SRI job means the handler itself broke.

## What to do

1. **Is the worker running?**
   ```bash
   cd /opt/comprobify && docker compose ps
   docker compose logs --since 30m worker | tail -50
   ```
   - Not running, or restarting: look at its last lines for the reason (a missing env variable, the database refusing connections). `docker compose up -d worker` starts it again.
   - `/health` failing means the database or the queue is down: check the cluster in DigitalOcean.
   - **Colas** stale for every queue with the worker up: the worker can't reach the database. Its log says so.
2. **Read the failed job's error** in **Trabajos**, and the same time in Sentry.
   - A passing cause (the database restarted, Mailgun was down, a deploy cut it short): press **Reintentar**. It asks first, goes back to its queue, and is recorded in **Registro**.
   - The same error again after a retry: it's a bug. Don't retry in a loop.
3. **Emails** (`email.send`, `documents.email`, `purchasing.email`) failing together: check Mailgun's dashboard (the domain, the account's limits and probation). A buyer's copy can be sent again from the document with **Reenviar al comprador**.
4. **`billing.daily`** failed: renewals, grace and the move to Gratis didn't happen today. Each step only does what is still due, so **Reintentar** it once the cause is fixed; it catches up.

## Escalate when

- A job fails again after a retry with the same error: open an issue with the queue, the error and the time.
- The worker crashes on start after a deploy: run the previous release again (`gh workflow run production.yml --ref <previous tag>`), and open an issue.
- `jobs.reindex_failed` keeps appearing across deploys: see "pg-boss's indexes" in [backups-and-restore.md](../guides/backups-and-restore.md#pg-bosss-indexes).
