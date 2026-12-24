# ADR-070: The MCP server and OAuth

## Status
Accepted

## Date
2026-12-23

## Context

PRD 5.14 plans an MCP server so a person can work with Comprobify from an AI assistant (Claude, ChatGPT and others): read first, then write with a preview and a confirmation, authenticated through the app's OAuth. The `AI_ASSISTANTS` module carries `MCP_READ` and `MCP_WRITE`. The Terms already promise that an assistant is authorised by a user from the Service, acts with that user's permissions, and changes nothing without their confirmation; and that its provider is the client's choice, not Comprobify's sub-processor.

Unlike an API key (ADR-068), here a person lets a third-party program act as them. That is what OAuth is for, and MCP's authorization spec requires OAuth 2.1 with PKCE, protected-resource metadata, and dynamic client registration, since assistants register themselves.

## Decision

**A remote MCP server at `https://api.comprobify.com/mcp`**, Streamable HTTP, stateless (no server-side session), built with the official SDK (`@modelcontextprotocol/sdk`) in a route handler of the web process. Stateless means one web instance or several serve it alike.

**The app is the authorization server**, through Better Auth's OAuth provider plugin (`@better-auth/oauth-provider`): authorization code with PKCE, dynamic client registration (RFC 7591), refresh tokens with rotation, revocation, and the metadata documents. The MCP endpoint publishes its protected-resource metadata (RFC 9728) pointing at `app.comprobify.com`. Signing in is the app's own sign-in, with its two-step verification.

**The consent screen is ours** (shared blocks, rule 19): the assistant's name and site, **which company** (one of the user's, and test or production), and what it may do: *Consultar*, or *Consultar y realizar operaciones* (with confirmation). A grant is one user, one company, one client, and those scopes. Tokens: access 1 hour, refresh 30 days.

**The assistant acts as the user**, with the user's permissions at each call, intersected with the grant's scopes and the plan's `MCP_READ` / `MCP_WRITE`. Removing the user from the company, or revoking the grant, stops it. Here the user's current permissions apply (not those at grant time, unlike a key): the assistant is the person's, not the company's.

**Where grants are seen:** each user's **Asistentes conectados** (in their account) lists and revokes their own; owners and admins see every grant on the company and revoke any. Granting and revoking are ACCOUNT events.

**Tools, read first:** find documents and read one (with its SRI status and messages), clients and products, the dashboard's figures, receivables aging, stock. They return what a screen would show, in the user's language, never raw XML or other companies' data.

**Writes are two steps, always.** A write tool (issue an invoice, void a document, record a payment, adjust stock) does not act: it validates, computes, and returns a **preview** (buyer, lines, totals, what will change) and a `confirmationId`. Only `confirm_action` with that id acts, as the same user and grant, within 10 minutes, once, and only for the exact input previewed (its hash is bound to the id). Where the client supports MCP elicitation, the confirmation is asked of the user directly; the two-step tool flow stays as the fallback. A test-copy grant says so in every preview.

**Logged as `mcp.call`** per tool call: the tool as `operation`, outcome, duration, company and user; never arguments or results (ADR-060). Rate-limited per grant on the limiter of ADR-067. What an assistant does is in the activity log as the user's, through the named assistant.

## Consequences

- New tables from the OAuth plugin (clients, grants, tokens), in the identity schema; a grant is also mirrored per company for its owners' view.
- Better Auth's plugin and the MCP SDK are new dependencies; both move fast, so their versions are pinned and their changelogs read on each bump.
- The texts already describe this. The review notes list what the assistant's provider receives: the tool results, which can hold personal data; that provider is the client's choice.
- Assistants run tools in loops; the per-grant limit and small results keep that cheap.

## Alternatives considered

- **API keys pasted into the assistant.** No consent screen, no per-user identity, a long-lived secret in a third party's settings.
- **A local MCP server the user runs** (stdio). Fine for developers, impossible for an accountant on claude.ai; remote serves both.
- **One-step writes trusting the assistant to ask first.** The Terms promise confirmation; the server must enforce it, not the model.
