# ADR-071: The read API, as built

## Status
Accepted

## Date
2026-12-24

## Context

ADR-067 decided the public API's shape, and ADR-068 its keys. Building the first part, the reads, raised questions those ADRs leave open. How are core's 170 error codes mapped to statuses without listing each one? What does a plan with no `API_RATE_LIMIT` get? What does the wrong host answer? Where do the request counts live? This records those answers. ADR-067 and ADR-068 stand as written.

## Decision

**What `/v1` answers first:**
- `GET /v1/me`;
- `GET /v1/documents`, and `GET /v1/documents/{id or access key}`;
- `GET /v1/clients` and `GET /v1/clients/{id}`;
- `GET /v1/products` and `GET /v1/products/{id}`;
- `GET /v1/openapi.json`.

The catalogues (`/v1/catalogs/…`) come with issuing. Their names, such as a payment method's, are today only in the app's message files, and a client needs them mainly to issue. So do the RIDE and the XML, which NEXT_STEPS already put with issuing. Each endpoint is a route handler in `apps/web/src/app/v1/` that calls one function of `packages/core/src/api/`, which reshapes what the screen's own function returns.

**Errors.** A `DomainError` keeps its code. Codes map to statuses in three steps:
1. The ones a client acts on, listed in `PROBLEM_STATUS`: 401, 403, 404, 409, 429, 500 and 503.
2. Any other code ending in `_NOT_FOUND`: 404.
3. Everything else: 422, a business rule refused the request.

Listing all 170 codes by hand would put a long list beside the code that drifts with it. A unit test reads every code core throws and fails when one whose name suggests another status (`FORBIDDEN`, `LIMIT`, `QUOTA`, `RATE`, `SUSPENDED`, …) is neither mapped nor on a short list of codes decided to stay 422. A new code like those has to be decided too. A Zod error is `422 VALIDATION_FAILED` with each field's path. Anything else is `500 INTERNAL`, logged with its cause; the client sees only the request id to quote.

**Rate limits.** A plan without `API_RATE_LIMIT` gets 60 requests a minute. Every other limit counts a missing value as 0, but a rate limit of 0 would turn the API off, which is what the `API_ACCESS` feature is for. The Integración plans seed 120. The limiter takes two rows from an unlogged table, the company's and the key's, rewritten in place each minute, so the table never grows. Both have the same limit for now. A refused request counts too.

**The API's host.** With `API_URL` set, the API host answers only `/v1`, `/mcp` and `/health`, and every other host answers `/v1` and `/mcp` with a 404. It isn't a redirect, as the landing host's is (ADR-048), because an API client that follows one would send its key to a page. Unset, as locally, one host serves both. `/v1` skips the request proxy's locale and page headers. Its missing paths answer as the API does, with a problem, never the app's HTML 404.

**Usage.**
- **Daily counts:** `api_key_usage` holds one row a key a day: requests answered, refused (4xx) and failed (5xx). The **Integraciones** page sums the last 30 days.
- **Owner:** the table belongs to tenancy, beside the keys, so the API module reads keys only through tenancy's index (NFR-ARCH-4).
- **Retention:** kept 2 years, pruned nightly through `app_prune_api_key_usage`.
- **The log line:** each request is one `api.request` line, with the route pattern (`GET /v1/documents/{id}`), status, duration, company and key id. Two log fields are added for it, `route` and `apiKeyId`.
- **Not counted:** a request with no valid key belongs to no key. It is only logged, and Cloudflare limits it (ADR-067).

**Lists.**
- **Documents:** page newest first, as the screen does.
- **Clients and products:** page oldest first by id, so a client syncing its copy goes through every row once, whatever is added meanwhile. They have exact filters (`identification`, `code`) to find what an ERP already knows.
- **Paging:** by keyset (ADR-047), at most 100 a page.

**The OpenAPI document is public**, like the docs site that will draw it, and is built from the same Zod schemas the endpoints parse and answer with.

## Consequences

- Issuing adds its endpoints to `API_V1_ENDPOINTS` and `packages/core/src/api/`, and the catalogues with their names in core.
- Production's draft Integración plans need `API_RATE_LIMIT` set in the plan editor, beside `API_KEYS_MAX`. Without it they get the default.
- `API_URL` is set in each environment's `RUNTIME_ENV` once the host's DNS record exists. Until then `/v1` answers on the app host, behind `API_ACCESS`, which no plan sells yet.

## Alternatives considered

- **Every code listed with its status.** Exact, but 170 lines that drift. The name check catches the ones that matter.
- **Counting usage from the log lines.** Better Stack keeps logs for weeks, not 2 years, and the page would depend on an outside service.
- **Redirecting the wrong host, as the landing does.** It suits browsers and harms API clients.
