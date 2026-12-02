# ADR-056: RLS policies the planner can use

## Status
Accepted

## Date
2026-12-02

## Context

Milestone 10's load test on staging (ADR-053) missed NFR-PERF-1 by a long way. With 20 users, page p95 was 12 to 22 seconds. With one user it was still 300 to 900 ms for most pages, and 2.8 seconds for receivables, against 300 ms. One user kept the database cluster at 20 to 40% CPU.

The cause was the tenant policy every tenant table had (ADR-004):

```sql
USING (app_is_system() OR tenant_id = app_require_tenant_id())
```

Postgres can't turn either side of that `OR` into an index condition. So:
- **A query that left the tenant to RLS read every company's rows.** The documents list read all 50,000 of the company's index entries and sorted them to show 25: 67 ms locally, and 0.35 ms with `tenant_id = …` written in the query. With 1,000 companies it would have read every company's.
- **`app_require_tenant_id()`, a plpgsql function, ran once a row.** Counting 50,000 invoices took 42 ms through RLS and 11 ms without it.

The receivables page also loaded every authorized invoice into the web to work out the balances (ADR-024).

## Decision

**The tenant policy is a plain equality, for every role:**

```sql
CREATE POLICY tenant_isolation ON <table>
  USING      (tenant_id = (SELECT app_require_tenant_id()))
  WITH CHECK (tenant_id = (SELECT app_require_tenant_id()));
```

The subquery makes Postgres work the function out once a query, and the equality is an index condition. It also keeps row estimates right, so plans stay sound. The list above reads its 26 rows in 1 ms, and the count takes 14 ms, with no change to the queries.

**System context is its own role, `comprobify_system`.** Without the `OR`, system context needs a policy of its own. A second permissive policy on the same role would be OR-ed back into the first, so it names other roles:

```sql
CREATE POLICY system_access ON <table> TO comprobify_system, <owner>
  USING ((SELECT app_is_system())) WITH CHECK ((SELECT app_is_system()));
```

- `withSystem` switches to it for its one transaction: `set_config('role', 'comprobify_system', true)` beside `app.rls_system`. It's the same connection and the same credential, so it costs no second pool and no second user. It ends with the transaction, which keeps it compatible with PgBouncer.
- The app role is a member with `SET TRUE, INHERIT FALSE`. It can switch, but never inherits the role's policy. If it did, every tenant query would be OR-ed again.
- The owner is named too, because migrations read rows in system context (CLAUDE.md mistake 20). Owner connections (`role: 'owner'` in `createDatabase`) set the flag and don't switch.
- Both policies still fail loud: with no context, `app_require_tenant_id()` raises.

**The system role may do exactly what the app may.** Migration 0079 copies the app's rights to it from the catalog: schemas, tables, columns, sequences, functions and default privileges. The catalog check (`findUnprotectedTables`, the boot guard and NFR-SEC-5's test) lists any right one role has and the other lacks. Switching therefore changes which rows are seen, and nothing else.

**The boot guard also checks the role itself:**
- it exists;
- it isn't a superuser and has no BYPASSRLS;
- the app can switch to it;
- the app doesn't inherit it.

**The role is created by hand, like the other two** (`docs/deployment.md`, `infra/postgres/bootstrap.sql`). The owner has no CREATEROLE, so migration 0079 can't create it. The migration stops with a message when it's missing.

**Also in this change:**
- **The aging report is worked out in Postgres** (ADR-024).
- **The web remembers which sessions it has recorded as started** (FR-NOT-4), so a page no longer tries the insert every time.

**What this changes in ADR-004.** ADR-004 decided against a separate system role as a privilege boundary. That still holds: the app can switch to the role, as it could set the flag, so the role stops no attacker who can run SQL. It exists for the planner. The costs ADR-004 named (a second pool, a second credential, every system call moved) don't apply to a switch within the transaction.

**Measured locally**, one user at a time, 50,000 invoices in one company:

| Page | Before | After |
|---|---|---|
| Dashboard | 320 ms | 125 ms |
| Documents | 73 ms | 40 ms |
| Documents search | 95 ms | 37 ms |
| Receivables | — (in the web) | 115 ms |
| Sales report | 80 ms | 48 ms |
| A document, clients, products | 35–56 ms | 35–56 ms |

The pages left over 100 ms sum the whole history: the seeded invoices all fall in one month (ADR-053).

## Consequences

### Positive
- Every query on a tenant table gets an index condition and sound row estimates from RLS alone, whether or not it states the tenant.
- The tenant check costs one call a query, not one a row.
- No query in tenant context can read another company's rows, even to discard them.

### Negative
- A third role to create on each cluster before deploying migration 0079.
- A right granted to the app must be granted to the system role too, and a right revoked from one must be revoked from both. The catalog check fails until they match.
- System context queries see both policies, OR-ed. They read across companies anyway.
- The owner's name is written into each policy. A cluster whose owner role is renamed needs its policies rewritten.

### Alternatives considered
- **A range, `tenant_id BETWEEN floor AND ceiling`,** which is the tenant in tenant context and every id in system context. One policy, no new role, and the scans and per-row cost are gone. But Postgres can't know the bounds when it plans, so it guesses a range keeps 0.5% of rows. Stacked on a query's own `tenant_id =`, it expected 240 invoices where there were 50,000, and chose a nested loop and a sort that spilled to disk.
- **Writing `tenant_id = …` in every query.** It depends on every query remembering, and the per-row function cost stays.
- **A BYPASSRLS role for system context.** NFR-SEC-4 forbids it, and it would make a mistaken query in system context invisible.
- **A second login role with its own pool.** It takes connections from the cluster's 22 (ADR-054) and adds a credential per environment, for no boundary the switch lacks.
