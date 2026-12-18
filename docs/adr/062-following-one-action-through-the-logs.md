# ADR-062: Following one action through the logs

## Status
Accepted

## Date
2026-12-18

## Context

One action in the app is several pieces of work in two processes. Issuing an invoice is a web request that queues the send to SRI, whose job queues the authorization, whose job queues the buyer's email. Each piece logs (ADR-060), but nothing tied the lines together. The proxy already gave each request an id (`x-request-id`), returned it in the response and tagged Sentry's errors with it, but log lines didn't carry it, and a job didn't know which request queued it. Finding everything one click caused meant guessing from timestamps.

## Decision

**A log context holds the ids of the work in progress,** in `AsyncLocalStorage` (`packages/config/src/log-context.ts`). The logger adds them to every line written inside it, so no call site passes them, and code written later gets them without doing anything:
- `traceId`: the action a chain of work started from;
- `jobId` and `queue`: the job running;
- `tenantId`: the company it is for, when its payload names one.

A line's own fields win over the context's.

**The worker opens the context for each job** (`createJobs`, `work`): its id and queue, its payload's `tenantId`, and its trace.

**A job carries its trace beside its payload,** under `_trace` in its data. The handler's payload schema drops the key, so no queue's shape changes. `enqueue` stamps it:
1. inside a job, with that job's trace, so a chain of jobs shares one;
2. else in a web request, with the request's id, read through `requestTrace`, which the web reads from the `x-request-id` header the proxy set;
3. else with nothing, and the job's own id starts a trace when it runs. A schedule's job starts one this way.

Searching one `traceId` in Better Stack then shows the request's jobs, the jobs they queued, and every call each made to SRI, Payphone or Mailgun. The worker also gives Sentry the trace, job and queue as tags, so an error leads to its lines.

**Only ids.** The context never holds anything from a request or a payload beyond the company's id, so it stays within the logging rules (CLAUDE.md rule 21).

**What new code does:**
- **Queue work through `jobs.enqueue`**, never pg-boss directly, and its trace follows.
- **Log inside a job or a request as usual:** the ids come from the context.
- **A new entry point that runs work outside a job,** such as a new process or a script, opens `withLogContext` with a fresh `traceId` for each unit of work.

## Consequences

- One click's whole chain is one search, across web and worker.
- Lines the web writes during a request don't carry its id yet. Next.js has no clean place to open a context per request; the jobs a request queues do carry it, and they do most of the work. That is left for later (`NEXT_STEPS.md`, Not scheduled).
- A job queued before this change has no `_trace` and starts its own trace when it runs.
- `AsyncLocalStorage` follows every `await`, so a context can't leak from one job into another running beside it.

## Alternatives considered

- **Passing the ids by hand** to each log call and each enqueue. Every function on the path would need them, and any new code that forgot would break the chain silently.
- **OpenTelemetry tracing.** It gives spans and timings, but its request spans carry headers, cookies and query strings, which ADR-008 keeps out of every tool. The ids alone give the chain.
- **The trace as a payload field.** Every queue's schema would change, and a handler could start depending on it.
