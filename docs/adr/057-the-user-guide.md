# ADR-057: The user guide on the docs site

## Status
Accepted

## Date
2026-12-10

## Context

PRD section 13 asks for a user guide in `docs/user-guide/`, in Spanish with English later, covering onboarding, invoicing, orders, stock, purchases, billing, roles and an FAQ on SRI statuses, "also served in-app as help". It doesn't say where a person reads it.

The docs site at docs.comprobify.com (`apps/docs`, VitePress, ADR-051) already exists. It is published by `docs.yml` when a merge changes it, and the public pages already link to it. Until now it held only a placeholder, waiting for the public API.

The options:

- **Pages inside the app.** They would ship with each release, need their own layout and search, and be closed to anyone who hasn't signed up.
- **The docs site.** It is already deployed, has search and a sidebar, and publishes on merge without a release of the app. It is also public, so it helps someone deciding whether to sign up.

## Decision

**The guide lives on the docs site, under `/guia/`** (`apps/docs/guia/`), not in `docs/user-guide/`, so the site can publish it. One page per area of the app, in the order a new company meets them: first steps, the company's settings, invoicing, SRI statuses and frequent questions, products and clients, inventory, purchasing, sales and collections, bulk invoicing, reports, users and roles, plan and payments, going to production, notifications.

**It is written in Spanish first.** `/en/guide/` says the guide is in Spanish for now and links to it. The English guide follows the Spanish one, page for page, when English-speaking companies sign up.

**The app links to it.** An **Ayuda** button beside **Mi cuenta** in the sidebar's footer, on desktop and in the mobile drawer, opens the guide in a new tab (`guideUrl` in `apps/web/src/lib/docs.ts`), in the person's language. Links from a screen to its own page of the guide can come later, one screen at a time.

**The guide uses the app's own words.** Buttons, menus and statuses are written as the app shows them, in bold, so a person finds what the guide names. A change to a screen's labels updates its page of the guide in the same piece of work (`docs/guides/documentation-checklist.md`).

**It describes what the person sees, never the system's internals.** No ADR numbers, tables or job names. Amounts and limits that the operator sets (prices, plan contents, quotas) are not written in; the guide points to **Plan** and the pricing page instead.

## Consequences

- The docs site is no longer a placeholder: its home page leads to the guide, and the API reference joins it with the public API (ADR-051).
- A wrong word in the guide is fixed by a pull request to `apps/docs/` and is live after the merge, with no release.
- The English guide is open work (`NEXT_STEPS.md`).
