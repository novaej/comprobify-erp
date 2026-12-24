# ADR-067: The public API

## Status
Accepted

## Date
2026-12-23

## Context

PRD 5.14 plans a public REST API for companies that invoice from their own systems, sold through the Integración plans (ADR-011) and the `API_ACCESS` feature. The MVP was built so this is cheap: every rule lives in core, takes an actor context that may carry an `apiKeyId` instead of a `userId` (NFR-ARCH-1, NFR-ARCH-5), takes and returns Zod schemas (NFR-ARCH-2), and raises `DomainError` with stable codes (NFR-ARCH-6). Documents already take an `externalReference` and an idempotency key (NFR-ARCH-3).

The PRD fixes some of it: `/v1/...`, tenant API keys hashed and scoped with test keys for the twin and live keys for the real company, RFC 7807 errors, idempotency keys, tenant- and key-level rate limits. The rest is open: where it lives, what it exposes first, how it pages, versions and counts usage. The keys themselves are ADR-068; webhooks ADR-069; the MCP server ADR-070.

## Decision

**Its own host, `api.comprobify.com`, served by the same web process.** `/v1/*` route handlers in `apps/web`, split by host like the landing pages (ADR-048, `hosts.ts`): the API host answers only `/v1/*` and `/mcp`, and the app host never answers `/v1`. One image and one process today; a host of its own means a later process of its own, or a Cloudflare rule for it alone, changes nothing for integrators. Bearer keys only: the API never reads a session cookie, so there is no CSRF surface and no CORS (it is server to server; a key is a secret that never belongs in a browser).

**Thin adapters, as the screens are.** Each endpoint parses the request with the core function's own schema, resolves the actor from the key (ADR-068), calls the same core function the app calls, and writes the result. No rule lives in a route handler (rule 1). Permissions, entitlements, standing (past due reads only), issue-point limits and quotas are core's, unchanged.

**What v1 exposes first**, in the order it is built:

| Resource | Endpoints |
|---|---|
| The key | `GET /v1/me`: the company, test or live, the key's scopes |
| Catalogues | `GET /v1/catalogs/{tax-rates, payment-methods, id-types, …}` |
| Documents | `POST /v1/invoices`, `POST /v1/credit-notes`; `GET /v1/documents` (filters, paging), `GET /v1/documents/{id or access key}`, `…/ride` (PDF), `…/xml`; `POST …/void`, `POST …/email` |
| Clients, products | list, read, create, update (by id, or by identification and code) |
| Batches | `POST /v1/batches` (lines as JSON), `GET /v1/batches/{id}` with its items |

**Built in this order**, each its own pull request: keys and the read API (this ADR and ADR-068), issuing through the API, webhooks (ADR-069), then the MCP server's read tools and its writes (ADR-070), which reuse what the API built.

Later, as asked for: guías, sale and purchase orders, stock, receivables, reports. **Never through the API:** the certificate, members and roles, the plan and payments, go-live, the legal texts. Those stay in the app, where a person does them.

**Issuing is asynchronous, as in the app.** `POST /v1/invoices` validates, numbers, signs and queues in one transaction, and answers `202` with the document and its status. The client follows it by polling `GET /v1/documents/{id}` or by webhook (ADR-069). SRI's answer never holds a request open.

**Shapes.** JSON, camelCase English names (rule 20), money and quantities as decimal strings (`"12.50"`, rule 14), dates as `YYYY-MM-DD` in Ecuador's calendar, instants as UTC ISO 8601. Ids are our UUIDs; a document is also found by its 49-digit access key. Bodies up to 1 MB.

**Errors are RFC 7807** (`application/problem+json`): `type` is `https://docs.comprobify.com/api/errors/<code>`, `code` the `DomainError` code, `title`, `status`, `detail`, and for a refused body `errors` with each field's path and message. One table maps codes to statuses (`FORBIDDEN` 403, `FEATURE_NOT_ENABLED` 403, `NOT_FOUND` 404, `LIMIT_REACHED` 409, validation 422, …), tested so a new code can't ship unmapped.

**Idempotency on every `POST`.** An `Idempotency-Key` header (recommended, not required) stores the response for 24 hours; the same key again returns it, and the same key with another body is `409 IDEMPOTENCY_MISMATCH`. Documents keep using their own column, which lasts as long as the document; the rest use one `api_idempotency` table per company, pruned nightly.

**Lists page by keyset** (ADR-047): `?limit=` (default 25, at most 100) and `?after=`; the answer is `{ data, next }`. No offsets, no totals.

**Versions.** `/v1` changes only by adding: new endpoints, new optional fields, new values a client must tolerate. Anything else is `/v2`, with `/v1` kept at least six months after it ships. The docs keep a changelog.

**The OpenAPI 3.1 document is generated from the Zod schemas** (`z.toJSONSchema`), served at `/v1/openapi.json`, and drawn on the docs site (`docs.comprobify.com/api`, Spanish first, English beside it), which replaces the previous API's documentation.

**Rate limits per company and per key**, a fixed window per minute: the company's `API_RATE_LIMIT` (by plan) shared by its keys, each key at most the same. Over it: `429` with `Retry-After` and the `RateLimit-*` headers. Counted in Postgres, in an unlogged table with one upsert per request, behind an interface. There is one web instance, so this is exact and cheap; the PRD's Redis comes with a second instance (PRD 9.2), and only the interface's implementation changes. A vector of its own, never the sign-in limiter (mistake 15). Requests with a bad key never reach the database's counter: Cloudflare rate-limits them per address.

**Usage is counted and logged.** One `api.request` line per request (route pattern, status, duration, key id, company; never the key, the body or the query, ADR-060), and a daily count per key (requests by status class) for the key's page in the app. Documents count against the plan's quota as they do from the app; a test key's documents don't (the twin's never do).

## Consequences

- Core functions that assume a person (`ctx.userId!`) must take a key's actor too. Each is found when its endpoint is built; the activity log records a key as its actor (ADR-068).
- DNS and Caddy get `api.comprobify.com` (the owner's, ADR-048).
- A new log event (`api.request`), Better Stack alert on 5xx bursts, a retention row for `api_idempotency` (24 hours) and the usage counts (2 years).
- The legal texts already describe the API "when available"; when it ships, `docs/legal/review-notes.md` compares them with what was built.

## Alternatives considered

- **`app.comprobify.com/api/v1`.** Simpler DNS, but it shares the host that carries session cookies, and splitting it out later breaks every integrator.
- **GraphQL.** A second way to express what core already has as schemas, and harder to rate-limit and cache. ERP integrators expect REST.
- **Synchronous issuing (wait for SRI).** SRI can take minutes or be down (ADR-055); a request can't hold that.
- **Redis for the limiter now.** A service to run and back up for a counter one Postgres table handles at today's scale.
