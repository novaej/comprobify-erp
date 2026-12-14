# ADR-058: A script policy by nonce

## Status
Accepted

## Date
2026-12-14

## Context

PRD 9.3 asks for security headers. Since the first security review every response has carried a Content-Security-Policy, but one that only blocks framing, plugins and `<base>` rewrites (`docs/security-review.md`, finding 4). It said nothing about scripts. If an attacker ever got markup into a page, its script would run.

Nothing is known to be injectable: React escapes what it renders, the legal texts are Markdown with HTML off, and the email preview is a sandboxed frame. A script policy is defence in depth, which is why the review rated it Low and the Milestone 10 hardening backlog held it.

It waited on Payphone. Its card widget (ADR-033) loads a script from Payphone's CDN, and that script may load others, from hosts we can't list without watching a real payment. A policy that lists hosts breaks the widget when Payphone moves a file.

What runs in our pages: Next's own bundles and the inline scripts it writes to hand a page its data, the theme script in the root layout (light or dark before the first paint), Sentry's browser client inside the bundle, and Payphone's widget on the Plan page.

## Decision

**Pages run only scripts that carry the request's nonce, and what those load.** The proxy (`apps/web/src/proxy.ts`) makes a random nonce for every request and sends the page this policy (`pagePolicy` in `apps/web/src/lib/security-headers.ts`):

```
frame-ancestors 'none'; object-src 'none'; base-uri 'self'; script-src 'self' 'nonce-<n>' 'strict-dynamic'
```

- **Next puts the nonce on its own scripts.** It reads it from the request's policy, which the proxy sets before the page renders. The root layout reads it from `x-nonce` and gives it to the theme script.
- **`'strict-dynamic'` lets a trusted script load others.** Next's loader inserts Payphone's widget, so it runs, and so does anything the widget loads. No host list to keep current.
- **`'self'` is for browsers too old for `'strict-dynamic'`**; newer ones ignore it when `'strict-dynamic'` is present.
- **React's dev build needs `eval`**, so `pnpm dev` adds `'unsafe-eval'`. The built app never has it.
- **Only scripts are limited.** Styles, images, fonts, frames and connections stay open: Payphone's widget brings its CSS, and 3-D Secure opens the card issuer's page in a frame, from hosts nobody can list in advance.

Responses the proxy doesn't handle (`/health`, `/api`, static files) keep the base policy from `next.config.ts`. They are not HTML pages.

**What it costs.** A nonce means a page can't be built once and served to everyone. No page was: the root layout reads the request's language, so every route already rendered per request (the build lists none as static, before and after this change).

## Consequences

- A script injected into a page doesn't run, and a page can't load a script from anywhere but through ours.
- An inline script added to a page must carry the nonce (`<Script nonce={…}>`, read from `x-nonce`), or the browser refuses it. The E2E suite's `look()` fails on any refused script, on every screen it reaches.
- Anything that injects scripts into our pages from outside, such as Cloudflare's Rocket Loader or email obfuscation, is refused. They are off for the app hosts already (CLAUDE.md, mistake 11).
- Payphone's widget is covered by the owner's test-card run (`docs/guides/payphone-test-card.md`), which now checks the browser console for refusals. Nothing automated loads the real widget.
- Finding 4 of the security review is fixed. It was the hardening backlog's last item, so the backlog's section leaves `NEXT_STEPS.md` until something is put off again (`docs/guides/documentation-checklist.md`).
