# ADR-063: What search engines see

## Status
Accepted

## Date
2026-12-23

## Context

Google found the public site on its own, but the pages told it little: a relative canonical link, no language alternates, no sitemap and no picture for a shared link. Nothing kept the app's pages (sign-in, sign-up, a company's screens) out of the index, and they answer on `app.comprobify.com` as well as on the one host used locally (ADR-048). The PRD (FR-UX-5) asks for the public pages but says nothing about search.

## Decision

**Only the public pages are indexed.** The locale layout says `noindex, nofollow` for every page; the landing, pricing and support pages say `index, follow` for themselves, through `publicPageMetadata` (`apps/web/src/lib/seo.ts`). A new page is hidden unless it opts in, so nothing private is listed by forgetting a tag.

**Full URLs point at the landing host.** The layout's `metadataBase` is `LANDING_URL`, or `APP_URL` with one host. Each public page has its canonical URL, an `hreflang` alternate per language plus `x-default` (Spanish), and its Open Graph URL, read at request time from the runtime env, never the build's.

**`sitemap.xml` lists the public pages in both languages**, with their alternates. `robots.txt` allows everything but `/api/` and names the sitemap: crawlers must reach the app's pages to see their `noindex`, which a `Disallow` would hide. Both are served on either host, outside the proxy, and say the same.

**One share image** (`opengraph-image.tsx`), drawn at request time from the logomark and the landing's headline in the page's language. Pricing and support re-export it, because a page's own Open Graph tags drop the inherited one. Its paths are public pages for the host split.

**The docs site has its own sitemap**, from VitePress, for `docs.comprobify.com`.

Registering the site in Google Search Console, submitting the sitemaps and removing stale results is the owner's, outside the code.

## Consequences

- A new public page joins `PUBLIC_PAGES` and calls `publicPageMetadata`; `hosts.ts` lists it too.
- The app's pages stay crawlable but unlisted; pages already indexed drop out as Google re-reads them.
- Changing the headline changes the share image; platforms cache it, so an old one can linger for a while.

## Alternatives considered

- **`Disallow` the app's paths in `robots.txt`:** a blocked page can still be listed from links to it, without its text, and its `noindex` is never read.
- **An `X-Robots-Tag` header from the proxy on the app host:** it would cover files too, but the app's files need a session, and one host serves both locally.
- **A static share image:** it could not follow the page's language, and would be one more asset to keep in step with the logomark.
