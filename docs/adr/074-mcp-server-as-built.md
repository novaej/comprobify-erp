# ADR-074: The MCP server and OAuth, as built

## Status
Accepted

## Date
2026-12-25

## Context

ADR-070 decided the MCP server: remote and stateless, the app as its OAuth server with Better Auth, our own consent screen, a grant per user, company and assistant, reads first, and writes only after a preview and a confirmation. By the time it was built, both libraries it names had moved on, and building it raised questions it leaves open:
- Which packages, and which OAuth routes go over HTTP, when the app has kept every Better Auth route behind server actions (ADR-009)?
- How does a grant carry its company, and how does revoking stop an access token that can't be revoked?
- What does a confirmation bind to, and how is it kept?
- How does the activity log name the assistant?

This records the answers. ADR-070 stands as written, except where this says otherwise.

## Decision

**The packages.**
- The MCP SDK's v2, `@modelcontextprotocol/server`, not `@modelcontextprotocol/sdk`. It is the SDK's stable line, on the 2026-07-28 spec. `createMcpHandler` serves a stateless endpoint from a route handler and falls back to stateless serving for clients still on the 2025 protocol.
- Better Auth's `@better-auth/mcp`: its `mcp()` is the OAuth provider with MCP's settings. It binds tokens to the MCP server's address, serves the RFC 9728 metadata, and verifies tokens in-process with `requireMcpAuth`. With it come the `jwt` plugin, which signs the access tokens, and `@better-auth/cimd`, client ID metadata documents.
- All pinned at 1.7.30, like `better-auth`. Core also pins `@better-auth/utils` to 0.5.2, the version `better-auth` pins, so its plugins share one copy of `@better-auth/core`; two copies make their types incompatible.

**The OAuth routes over HTTP are an allow-list.** `/api/auth/*` mounts Better Auth's handler for five routes only: `oauth2/authorize`, `oauth2/token`, `oauth2/register`, `oauth2/revoke` and `jwks`. Everything else there answers 404, so sign-in and sign-up stay server actions with our rate limits and checks. Consent and continue are called from our pages through `auth.api`. The JWT plugin's own `/token` is disabled. The only grants are `authorization_code` and `refresh_token`: every token is a person's grant, and open registration would otherwise give anyone a `client_credentials` client. The metadata drops what the plugin advertises but we don't serve: introspection and back-channel logout.

**Registration, open.**
- **Who may register:** anyone, as MCP expects, through dynamic client registration (RFC 7591). Assistants that publish a client ID metadata document need none. Registration is limited to 100 an hour per address (`oauth-register:ip`); assistants register from their own servers on behalf of many people. The token endpoint isn't limited per address, for the same reason.
- **Fetching a client's metadata document:** the address is the client's, so the fetch goes through CIMD's Node transport. It resolves the name once, refuses private and reserved addresses, connects to the address it checked, and follows no redirect, as the webhook client does (ADR-073).

**The flow.**
1. With no session, `authorize` sends the user to `/oauth/sign-in`, which goes through our own sign-in, two-step verification included. Then `/oauth/continue` sends them back to `authorize`, with the original request rebuilt from the signed query, without the signature, the plugin's markers and `prompt=login`.
2. With a session, the plugin's post-login step sends them to `/oauth/company`. There they choose one of their companies whose plan has `MCP_READ`; a test copy is a company of its own. The choice is stored on the session as `oauth_tenant_id`, apart from `active_tenant_id`, so authorizing an assistant never changes the company being worked in.
3. `/oauth/consent` shows the assistant, its site, the company, the test copy's notice, and *Consultar* or *Consultar y realizar operaciones*. The second is offered only when the plan has `MCP_WRITE`. Both pages check the plugin's signature on the query before showing anything.

**A grant.**
- **What it is:** Better Auth's consent. Its `reference_id` is the company, so a grant is one user, one assistant and one company.
- **Scopes:** `mcp:read`, `mcp:write` and `offline_access`, for the refresh token.
- **Tokens:**
  - The access token is a JWT, one hour, bound to the MCP server's address and carrying the company as `tid`.
  - The refresh token lasts 30 days and rotates on use; MCP's 30-second window lets a retried refresh get the same answer.

**Who sees grants.**
- Grants are **not** mirrored per company as ADR-070 planned. Owners and admins (`assistants.manage`) read them from the identity tables through core, which checks their role.
- **Asistentes conectados**, on the account page, lists a user's own grants. **Asistentes de IA**, on Integraciones, lists every member's grants on the company.
- Both revoke: the consent is deleted and its refresh tokens are revoked.
- The OAuth tables are global identity tables, like `sessions`, and hold credentials, not records. So the app role has `DELETE` on them, as ADR-009 gave `sessions` and `two_factors`. The daily identity prune removes tokens a day past their end.

**Every call is checked again.**
- A JWT can't be revoked, so the MCP server doesn't trust the token alone. On each request it:
  - verifies the token: signature, issuer, audience, `azp`, and the `at+jwt` type, which Better Auth 1.7 leaves to the resource server;
  - finds the grant, which must still stand;
  - resolves the user in the token's company with their permissions as they are now;
  - checks the plan still has `MCP_READ`;
  - takes the API's per-minute limit, counted for the company and for the grant (ADR-067).
- So revoking, removing the member, or the plan losing the module stops the assistant at its next call, not when its token expires.
- The writes need the grant's `mcp:write` and the plan's `MCP_WRITE`. The user's permissions still apply to each action, as on screen.

**The tools.**
- **The reads** reuse the public API's and the screens' own functions: `whoami`, `search_documents` and `get_document`, `search_clients` and `get_client`, `search_products` and `get_product`, `dashboard`, `receivables_aging` and `stock`. `receivables_aging` lists at most 50 invoices, with totals over all of them.
- **What they return:** JSON, with codes rather than words in any one language. Amounts are strings, dates are Ecuador dates. ADR-070's "in the user's language" is left to the assistant, which speaks the user's language anyway.
- **A refusal** (`NOT_FOUND`, `FORBIDDEN`, an invalid input) is a result the assistant reads, not a protocol error.

**A write is a preview, then `confirm_action`.**
- **The previews:** `preview_invoice`, `preview_void`, `preview_payment` and `preview_stock_adjustment`. Each checks and computes, then stores the action with its validated input in `assistant_confirmations` and returns the preview with a `confirmationId`.
  - The void preview already refuses what the void would refuse: a document not authorized, or a consumidor final invoice.
- **`confirm_action`:**
  - It claims the row in one statement: the same user through the same assistant, not yet confirmed and not past its 10 minutes. Then it runs the stored input.
  - ADR-070 bound a hash of the input to the id. Keeping the input itself binds it more tightly: there is nothing to compare, because nothing else can run.
  - An invoice takes the confirmation as its idempotency key.
  - What came of it, `DONE` or the error's code, is kept with the row. Only those columns can change.
- **MCP elicitation** is not used yet. The two steps work with every client and ADR-070 makes them the fallback, so asking the user directly can come later for the clients that support it.

**Kept and logged.**
- `assistant_confirmations` is a tenant table with forced RLS. Its rows are deleted after 30 days only by `app_prune_assistant_confirmations`, from `retention.prune` (`RETENTION.assistantConfirmationDays`).
- **The activity log** names the assistant a person acted through: `audit_events.actor_assistant`, filled from the actor context. Actividad reads "Ana Dueña, mediante Claude, anuló el comprobante". Granting and revoking are `assistant.authorized` and `assistant.revoked`.
- **Each tool call** is one `mcp.call` line: the tool as `operation`, the outcome, duration, company and user, never the arguments or results.

**Where it lives.**
- The MCP server is at `${API_URL ?? APP_URL}/mcp`, with its metadata at `/.well-known/oauth-protected-resource/mcp`. Both go with the API host when it is set (`lib/hosts.ts`).
- The authorization server stays on the app host, with its metadata at `/.well-known/oauth-authorization-server/api/auth`.
- Locally, `http://localhost:3000/mcp` is accepted; anywhere else the address must be HTTPS.
- These endpoints and the token endpoints answer CORS for any origin, without credentials, so browser clients such as MCP Inspector work. Authorize is a page and has none.

## Consequences

- Setting `API_URL` later moves the MCP server's address, and tokens are bound to the old one. Assistants connected before must connect again.
- A grant on the test copy is separate from one on the real company. The same assistant can hold both.
- Revoking an assistant takes effect on its next call, at the cost of reading the grant and resolving the actor on every request.
- `@better-auth/mcp`, `@better-auth/cimd` and the MCP SDK v2 are young: their changelogs are read on every bump, and `@better-auth/utils` moves with `better-auth`.

## Alternatives considered

- **`oauthProvider()` with a hand-written MCP layer.** `mcp()` is that provider already configured for MCP: the resource binding, the metadata and the token check.
- **Mounting Better Auth's whole handler.** It would put sign-in and sign-up on HTTP, past our rate limits and the closed sign-up.
- **Opaque access tokens, revocable at once.** That means a database read per call as well, and the per-call grant check gives the same effect with the JWT.
- **A hash of the input bound to the confirmation.** Storing the input and running it is simpler and leaves nothing to compare.
- **Putting the company on the active session.** Authorizing an assistant would switch the company the person is working in.
