# ADR-054: The connection budget

## Status
Accepted

## Date
2026-11-30

## Context

A DigitalOcean Postgres cluster allows a fixed number of connections: 22 on the smallest size, which staging uses. Past it, Postgres refuses the next one ("remaining connection slots are reserved for roles with the SUPERUSER attribute").

Each process opens two pools: its queries' (`createDatabase`) and pg-boss's. Neither had a size set, so each could grow to node-postgres's default of 10. That's 20 for the web and 20 for the worker, against 22. The load test's seed on staging ran out: once the worker fetched a backlog at once (ADR-005), its pools filled and the next process was refused. In production the same would refuse a user's page during a large batch.

## Decision

**Every pool has a size, and the sizes add up to the cluster's limit.**

| Process | Queries | pg-boss | Total |
|---|---|---|---|
| web | 6 | 2 | 8 (`WEB_DATABASE_CONNECTIONS`) |
| worker | 6 | 3 | 9 (`WORKER_DATABASE_CONNECTIONS`) |
| migrate | 1 to 2 | 2 | at a deploy, beside the old web and worker |
| `perf` | 3 | 1 | 4 |
| `run-job`, `super-admin`, `rotate-cert-key` | 1 | 1 | 1 to 2 |

The web and worker read their total from the environment; pg-boss's part is fixed in code (`JOBS_CONNECTIONS`) and the queries get the rest. The web's pg-boss only sends, a short insert. The worker's also fetches, completes and runs the supervisor. 8 + 9 leaves 5 for the migrate step, an operator's script and an admin client. A larger cluster raises the two variables; nothing else changes.

**A full pool waits, then fails.** A request that finds every connection busy waits for one, for at most 10 seconds, then fails with an error rather than hang. A transaction lasts milliseconds, so the wait is short until the database itself is the bottleneck.

**Why fewer connections are enough.** The smallest cluster has one vCPU, which runs one query at a time. More connections than a few per process only queue inside Postgres instead of in the pool, and each costs the server memory. The worker allows about 45 jobs at once across its queues, but a job holds a connection only while its transaction runs. The load test shows whether the pools keep NFR-PERF-1 and NFR-PERF-3 (ADR-053).

## Consequences

### Positive
- No process can take the connections another needs: a batch can't refuse a user's page.
- The budget is written down, and resized with two variables when the cluster grows.

### Negative
- A busy process waits for its own pool instead of borrowing an idle one from another process.
- A sixth simultaneous script or client beyond the spare 5 is still refused.

### Alternatives considered
- **DigitalOcean's connection pool (PgBouncer, transaction mode).** Free, and our code works with it: tenant settings and pg-boss's locks are per transaction, and node-postgres sends no named prepared statements. The migrate step would need the direct connection. But it shares the same 22 server connections, so it adds clients, not capacity. It pays once there are more processes than the 22 can share, such as a second web instance (PRD 9.2, step 5). The explicit sizes are needed either way, as they set what each process asks of it.
- **A larger cluster.** The next size has about 47 connections and twice the memory, at about twice the cost. Whether production needs it is for the load test's figures to say; it isn't needed to stop the processes exceeding the limit.
