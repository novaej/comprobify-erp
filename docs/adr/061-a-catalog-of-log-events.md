# ADR-061: A catalog of log events

## Status
Accepted

## Date
2026-12-18

## Context

Every log line carries an `event`, the name searched and alerted on in Better Stack (ADR-008, ADR-060). The names were plain strings written where each line is logged: about 55 of them, from `web.started` to `payphone.amount_mismatch`, listed nowhere. A misspelt name would quietly become a new event that no search or alert matches, and nobody setting up alerts could see what exists without reading the code. One line, the database pool's error, had no event at all.

## Decision

**The names live in one typed list,** `LOG_EVENTS` in `packages/config/src/log-events.ts`, each with the levels it is logged at and when it is written. The logger's `event` field is typed to those names, so a name that isn't in the list fails the typecheck. The pool's error became `db.pool_error`.

**The docs table is the same list,** in `docs/guides/log-events.md`, with the alerts worth setting. A test holds them together:
- the table has every name in the catalog, at the same levels, and no other;
- every name in the catalog is logged somewhere in the code, so the table never promises a line that can't appear.

**A new event** is a name in the list and a row in the table, in the same change (`docs/guides/documentation-checklist.md`). Names are `<area>.<what happened>`; a call to an outside service is `<service>.call` from its client.

## Consequences

- A typo in an event name is a type error, and the list of valid names appears in the message.
- Better Stack's alerts are set up from one table, which can't drift from the code.
- Adding an event touches two files more than before, in exchange for both checks.
- Messages stay free text: the event is the stable part to search, the message is for reading.

## Alternatives considered

- **A table in the docs alone.** Nothing would hold it to the code, so it would drift.
- **Generating the docs from the code at build time.** The docs site is built apart from the app, and a test comparing the two gives the same guarantee with less machinery.
- **A logger method per event** (`log.sriCall(…)`). It fixes each event's fields too, but rewrites every call site for little more than the type already gives.
