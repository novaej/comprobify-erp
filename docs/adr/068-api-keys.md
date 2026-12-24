# ADR-068: API keys

## Status
Accepted

## Date
2026-12-23

## Context

The public API (ADR-067) authenticates with keys a company creates. The PRD asks for them hashed, scoped, with per-key usage, test keys for the twin and live keys for the real company. The Terms of Service already say what a key's acts are: "Lo que se haga con una clave de la API … se tiene por hecho por el Cliente, con los permisos del usuario que la otorgó", and that a key can be revoked. The previous API learned that a key minting another key must never gain scopes it lacks.

## Decision

**A key is a secret shown once.** `cpk_live_` or `cpk_test_` followed by 32 random base62 characters (190 bits). The prefix says what it is at a glance and lets secret scanners recognise one in a public repository. Stored: the first 12 characters, to show it as `cpk_live_AbC…`, and the SHA-256 of the whole key; a key this random needs no slow hash. The full key exists only in the creation dialog.

**A key belongs to one company: a live key to the real one, a test key to its twin.** It works only there. Before go-live a company can only create test keys. The table, `api_keys`, is a tenant table with forced RLS: name, prefix, hash (unique), scopes, issue-point restriction, `created_by`, `created_at`, `last_used_at` (written at most once a minute), optional `expires_at`, and `revoked_at` with `revoked_by`. Never deleted (rule 12): revoked.

**Finding a key before knowing the company.** A request arrives with only the key. `app_resolve_api_key(hash)` is a `SECURITY DEFINER` function that returns the key's id and company for an active, unexpired key, and nothing else; the app role may call it outside system context, like a sign-in lookup. Everything after runs in that company (`withTenant`).

**Scopes are the app's permissions** (`documents.read`, `documents.issue`, `documents.void`, `clients.read`, `clients.manage`, `catalog.read`, `catalog.manage`, …), so core checks a key exactly as it checks a person (FR-ROLE-3). The dialog offers presets (read only; issue documents; everything the API allows) and a custom list. **A key never holds more than its creator had when it was made**, and a key can't create keys.

**Keys belong to the company, not the person.** They keep working when their creator leaves or changes role: an integration must not stop because an employee left. The owner and admins see every key with who made it, and revoke any. The Terms' "con los permisos del usuario que la otorgó" is read as the permissions at the time of granting, which a key's scopes never exceed; the owner chose this reading over the stricter one below.

**A key may be limited to issue points**, as a member is (FR-ROLE-2): an ERP that invoices from one branch gets a key for that branch's points.

**Who manages them:** a new permission, `api_keys.manage`, for owners and admins. The **Integraciones** page lists keys (name, prefix, scopes, creator, last used, requests in the last 30 days), creates, and revokes. Revoking takes effect on the next request: keys are looked up every time, by an indexed hash, and never cached. `API_KEYS_MAX` limits how many active keys a company has; the `API_KEYS` feature gates the page.

**What a key does is the company's, and the activity log says which key.** `audit_events` gains `actor_api_key_id`; a key's acts show as "Clave «ERP Bodega» (creada por Ana)". Creating and revoking a key are ACCOUNT events.

## Consequences

- The actor context's `apiKeyId` branch, there since Milestone 1, gets used; core code that reads `ctx.userId` for a person's name or email (a purchase order's reply-to) needs a fallback.
- A twin reset keeps the twin's keys, like its members, so an integrator's test setup survives it.
- If a key leaks, the owner revokes it and makes another; a GitHub secret-scanning partnership can come later, since the prefix is already distinctive.
- The privacy policy already lists "claves de la API (almacenadas solo como hash)".

## Alternatives considered

- **OAuth client credentials for integrators.** Standard, but two secrets and a token endpoint for what one bearer key does; ADR-070 uses OAuth where a person authorises a third party.
- **Keys tied to their creator** (the stricter reading above). Safer if an admin turns hostile, but an employee leaving would silently break invoicing.
- **bcrypt or argon2 for the hash.** Built for guessable passwords; a 190-bit random key gains nothing and costs a slow hash on every request.
