# Security review

The Milestone 10 review (PRD 9.3, PRD section 15: no open high or critical finding before the cutover). Each finding has its severity, what was done and where. The next review starts from this one: recheck the accepted findings and the dependency audit (`docs/guides/git-flow.md`, "Audit findings").

## 2026-11, before the cutover

No high or critical finding is open.

### Findings

| # | Severity | Finding | State |
|---|---|---|---|
| 1 | Medium | No security headers: any site could frame a page (clickjacking on a confirm dialog), and nothing set `nosniff`, a Referrer-Policy or HSTS | **Fixed.** Every response carries a CSP with `frame-ancestors 'none'; object-src 'none'; base-uri 'self'`, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a Permissions-Policy and HSTS; `X-Powered-By` is gone (`apps/web/src/lib/security-headers.ts`, checked by `tests/e2e/smoke.spec.ts`) |
| 2 | Medium | CSV formula injection: a client or product named `=HYPERLINK(…)` became a live formula in the Excel of whoever downloaded the list or a report | **Fixed.** `toCsv` writes a value that starts with `=`, `+`, `-`, `@`, a tab or a carriage return as text, with an apostrophe in front, unless it is a number such as `-12,50`; `parseCsv` takes the apostrophe off, so an exported file imports as it was. The valuation CSV, which had its own writer, now uses `toCsv` (`packages/core/src/kernel/csv.ts`) |
| 3 | Low | The sign-in `next` path accepted a tab or line break, which browsers drop, so `/\t/evil.test` reads as `//evil.test`. Not exploitable, since every path gets the locale prefix (`/es/…`) | **Fixed.** Control characters are refused (`apps/web/src/server/paths.ts`) |
| 4 | Low | The CSP doesn't limit scripts. React escapes everything it renders, and the only raw HTML is the legal texts (markdown-it with HTML off) and the email preview (a sandboxed frame), so it is defence in depth | **Fixed.** Every page carries `script-src 'self' 'nonce-…' 'strict-dynamic'` with a new nonce per request, so Payphone's widget loads what it needs without a list of its hosts (ADR-058). The E2E suite fails on any refused script; the owner's test-card run checks the real widget |
| 5 | Low | Sign-up says when an email already has an account, so an address can be tested | **Accepted.** Limited to 5 sign-ups an hour per address; sign-in and the password reset answer the same either way. Hiding it would leave a real user unsure why no email came |
| 6 | Low | SSH is open to every address on the droplets | **Accepted.** GitHub's runners deploy from no fixed address. Key-only login as one unprivileged user, no root, `MaxAuthTries 3`, fail2ban, and automatic security updates (`infra/terraform/modules/droplet/cloud-init.yaml.tftpl`) |
| 7 | Info | Per-IP rate limits are off when no client address is known | **Accepted.** Only locally: in staging and production Caddy always sets it, from Cloudflare's header and only from Cloudflare's ranges. Per-email limits stay on |

Fixed earlier in Milestone 10, each in its own pull request:
- server-side Sentry tracing sent headers, cookies and the referer: tracing is off, and events are scrubbed (ADR-008);
- the lint rule that refuses SQL built from values (rule 13, ADR-004);
- pg-boss's warnings went unheard (ADR-005);
- node-forge 1.4.3, the signer's RSA library.

### What was checked and found sound

- **Tenancy:** forced RLS with the fail-loud policies on every tenant table, proven by the catalog test and the isolation sweep between companies and twins; system context only with a logged reason, through the `comprobify_system` role, which has exactly the app's rights and which the app never inherits (NFR-SEC-1 to NFR-SEC-5, ADR-056).
- **Permissions:** every core entry point checks a permission, directly or through its module's `canRead`/`canManage`; the platform area through `PlatformActor` (FR-ROLE-3).
- **Authentication:**
  - Better Auth is called from the server only: none of its HTTP routes is mounted.
  - Passwords are 10 to 128 characters, and the email must be verified.
  - Limits are kept per abuse vector, in Postgres.
  - The 2FA code is locked out after 10 wrong tries, a TOTP can't be used twice, and the super admin is always asked for a code.
  - Single-use links are checked on `GET` and consumed on `POST`.
  - A password reset ends every session.
  - Sessions have an idle timeout.
- **CSRF:** mutations are server actions, which Next checks against the page's origin; the route handlers are all `GET` and read-only.
- **Uploads:**
  - The type is read from the file's bytes, never from its name or the browser.
  - Each field has its own size limit: 500 KB for a logo, 2 MB for a proof, 2 MB for a CSV.
  - Proofs are served with `nosniff`.
- **XML:** xmldom resolves no external entities, and xmllint runs with `--nonet` and no `--noent` (no XXE).
- **Outbound calls:** SRI's and Payphone's addresses come from the environment, never from a user (no SSRF).
- **Open redirects:** `safeNextPath` and `safeBack` keep only the app's own paths.
- **HTML:** emails escape every value; the legal texts are Markdown with HTML off; the email preview is a sandbox with no scripts.
- **Payments:** a card payment's amount comes from the payment, never the request, and a different amount Payphone confirms is never applied (ADR-033).
- **Secrets:**
  - Secrets are never in git, history included.
  - Env is validated at startup.
  - P12 keys are encrypted with AES-256-GCM, and the key can be rotated (ADR-052).
  - Logs keep only an allow-list of fields.
- **Infrastructure:**
  - Only Cloudflare reaches ports 80 and 443.
  - The web port is not published.
  - The image runs as `node`.
  - The app role is not a superuser and has no `BYPASSRLS`, and the app refuses to boot otherwise.
- **Dependencies:** `pnpm audit --prod --audit-level high` is clean. The remaining moderate and low findings are read and accepted in `docs/guides/git-flow.md`.
