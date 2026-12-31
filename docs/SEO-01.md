# SEO-01 — Public product information and deployment verification

Issue [#160](https://github.com/AnarresyUrras/despensa/issues/160) adds a separate,
crawlable public product landing page in German, Spanish and English. It uses
the [approved Squiroo identity](design/BRAND.md), with forest green, cream, sage,
the existing artwork and a dedicated 1200×630 PNG social preview derived from
the approved logo.

## Public and private routes

- The canonical public URLs are
  `https://www.squiroo.app/welcome/de.html`,
  `https://www.squiroo.app/welcome/es.html`, and
  `https://www.squiroo.app/welcome/en.html`. Each has its own language, title,
  description, self-canonical URL, alternate-language links and Open Graph and
  Twitter metadata. German is the explicit `x-default`.
- The existing app still opens directly at `/` on the same origin. This keeps
  account sign-in, recovery callbacks, installed PWA identity, start URL,
  household-specific data, and existing session behavior unchanged. The login
  and registration screens link to public information in the active app
  language. If JavaScript is unavailable, the root document links to all three
  public language versions.
- The landing pages are static complete HTML files, not authenticated React
  routes. They have no executable scripts, account/session bootstrap,
  tracking, client requests for household data or analytics metadata.
  Controlled links switch between languages with ordinary URL navigation;
  the app link opens the existing app. Choosing a public page language does not
  change a signed-in user's saved app language.
- The application document sends `noindex,follow` in its HTML. The robots file
  permits the root and query variants so crawlers can see that directive,
  permits public resources, and disallows unrelated paths by default. Only
  the three public pages are listed in the sitemap, with reciprocal localized
  alternates. These directives are indexing guidance, not access control.
  Existing Supabase Auth and row-level authorization remain independent.
- Static public paths under `/welcome/` bypass the service worker's fallback
  to the cached application shell. They never get substituted with a
  previously loaded app document when the network is unavailable.
  The original root service worker registration, cache ID, manifest, scope,
  start URL and offline behavior are retained.

The public page describes features that exist already: pantry and freezer
management, recipes, meal planning and a shared shopping list. The structured
data is a Schema.org `SoftwareApplication`, with localized description,
language, actual features, app category and real brand image. It deliberately
does not invent ratings, reviews, download counts, pricing or offers. No
Google rich-result eligibility or search ranking is promised.

## Maintain the public pages

Edit the three localized strings in
[`scripts/public-landing.mjs`](../scripts/public-landing.mjs), then regenerate:

```sh
node scripts/generate-public-landing.mjs
```

The generated HTML, robots.txt and sitemap.xml are version-controlled files
under `public/` served unchanged by Vite's production build, including the
literal .html URLs. Metadata, canonical URLs and alternates derive from the
same locale-path mapping. The dedicated CSS uses system fonts and avoids
additional runtime dependencies. The social image is the approved vector logo
rendered on a cream canvas with a sage frame, at 1200×630 pixels; update its
declared dimensions only if the underlying file changes.

The permanent unit tests verify generated-file parity, country/language
metadata, schema content, the actual PNG dimensions, public assets,
crawlability directives and no app/runtime bootstrap. Desktop and mobile
browser tests exercise real built HTML without JavaScript, the three language
links, app navigation, no private client data on a public page, keyboard skip
link and responsive layout. The existing authentic v2 onboarding test also
covers navigation from login to public information and back, then visiting a
public page as a signed-in member and returning to the same synchronized
household without changing the existing committed records.

## Local audit results (23 December 2026)

- Final Vite production build and all six new Playwright desktop/mobile cases
  passed. The cases exercised all three languages at 320, 390 and 1440 pixels,
  with no horizontal document overflow, no missing images, visible skip-link
  focus, working plain HTML links and a working root-app entry.
- Nine axe-core 4.11.1 scans (three languages × three widths), using WCAG 2.0
  and 2.1 A/AA tags, reported zero violations and zero incomplete checks.
  Color contrast ratios from the approved palette: forest/cream 10.71:1,
  muted/cream 7.45:1, muted/off-white 8.21:1 and forest/sage 5.62:1.
- Lighthouse 13.9.1 mobile lab audits of the three exact built public pages
  served locally reported 100/100 performance, 100/100 accessibility,
  and 100/100 SEO for each locale. First and Largest Contentful Paint were
  0.752–0.757 seconds, Total Blocking Time 0 ms, Cumulative Layout Shift
  0, and transfer weight 43,043–43,301 bytes. These are local simulated
  results. There is no field INP or other field Core Web Vitals result yet.
- Unit and integration tests verify static generated files, localized auth links,
  service-worker exclusion and social-image validity. The complete authenticated
  v2 matrix is a separate release gate; this audit alone does not certify it.

## Production deployment checklist (after explicit release approval)

No domain, Search Console, sitemap submission or production change is needed
to develop or test this branch. Complete these steps after the authorized
merge and deployment:

1. Verify the Vercel production deployment matches the reviewed main commit.
   Confirm that the apex domain redirects to the canonical www origin, and
   each exact localized public URL returns HTTP 200 without authentication or
   a preview-only `X-Robots-Tag: noindex`. Check actual HTML response bodies,
   not only what the app renders.
2. Check `/robots.txt`, `/sitemap.xml`, the absolute canonical URLs, language
   alternatives and the 1200×630 social image against the deployed origin.
   Verify root HTML still contains `noindex,follow`. Test the localized app
   links, normal sign-in, password recovery, account language, returning to a
   signed-in household, and the installed PWA launch/offline behavior. Existing
   backend authorization and RLS still govern all household access.
3. In Google Search Console, select or add a domain property for
   `squiroo.app`. If ownership has not already been verified, an authorized
   domain administrator can add the prescribed DNS TXT record without
   replacing existing records. Wait for verification; do not claim success
   before Search Console confirms it.
4. Only after verifying ownership and the live sitemap contents, submit
   `https://www.squiroo.app/sitemap.xml`. Inspect the public URLs using URL
   Inspection and verify their declared/selected canonical and indexability
   once Google has crawled them; verify the private app entry remains
   excluded. Check Schema.org validation and social previews against the live
   public pages. No authenticated data or URL with account credentials should
   be submitted.
5. Check mobile layout and lab performance on the deployed pages, and
   monitor actual field Core Web Vitals only when sufficiently representative
   field data becomes available. Synthetic local results are not a guarantee
   of search ranking, field performance or full accessibility conformance.

Ownership verification, sitemap submission, production deployment/smoke
verification and post-launch field data are explicitly pending; they cannot be
certified from the source branch or local browser tests.


## Public crawl and indexing checks (#316)

### Observed state (2026-12-30)

Google Search Console showed `Page with redirect` for `/welcome/de.html` (last crawled December 24), `/welcome/es.html` and `/welcome/en.html` (last crawled December 23) on the `www` host. The `/` app entry had also been crawled on December 19. These are historical observations, not live checks. A current Search Console session in the development browser requires account authentication. The owner supplied a screenshot of the live German URL inspection (December 30, 2026, 02:21 CET): Google explicitly reported that the URL is available and the page can be indexed. This verifies current German eligibility, not that it is already in the index. The Spanish and English live inspection details were not shared, but at 02:26 CET the owner confirmed that indexing had been requested for all three canonical pages. Actual Google indexing and selected canonical status are still pending verification.

The production public-response probe passed **38/38** checks. Each of the three localized pages returns HTTP 200 without a redirect, for ordinary and crawler-like User-Agent requests. Every page has a self-canonical URL, reciprocal DE/ES/EN/x-default alternatives, localized HTML headings and description, no index-blocking directive, and no executable redirect script. The canonical sitemap returns 200, contains exactly those three URLs, and repeats reciprocal alternatives. `robots.txt` allows `/welcome/` and points to the canonical sitemap; the private app root remains intentionally `noindex,follow`. Both the bare domain root and German welcome path correctly return a permanent redirect to the `www` host. These observations do not establish Googlebot's actual response or current indexing.

No broken redirect was reproduced. Do not remove the intentional host redirect or make the private app indexable to fix a historical report.

### Repeatable public check

From the repository with dependencies installed:

```sh
node scripts/check-public-seo.mjs
```

This read-only command requests a small fixed set of public URLs, does not follow redirects, and fails if the technical contract no longer holds. It does not access private household data, submit URLs, or inspect a signed-in Search Console account. The crawler-like header is a diagnostic only, not a Google indexing test. Unit coverage includes injected crawler-only redirects, a wrong canonical, a noindex header, and exposure of the intentionally excluded app root.

### Search Console follow-up

1. Select the `squiroo.app` Domain property and inspect the exact canonical German, Spanish and English pages individually.
2. Record separately the indexed URL status, last crawl, user-declared canonical and Google-selected canonical, then run **Test live URL**. A positive live test indicates eligibility, not that the URL is already indexed.
3. If all technical checks pass, request indexing of the three canonical public pages where appropriate; submit/retain `https://www.squiroo.app/sitemap.xml`, not the redirected host. Requests do not guarantee indexing or improve rankings by themselves.
4. If a live test still reports a redirect, inspect the destination and current response before making any change. Keep the root app entry excluded. Recheck the report after Google recrawls the public URLs and distinguish genuinely new errors from stale results.

Official references: [Redirects and Google Search](https://developers.google.com/search/docs/crawling-indexing/301-redirects), [Localized versions of pages](https://developers.google.com/search/docs/specialty/international/localized-versions), [URL inspection](https://support.google.com/webmasters/answer/9012289).

The technical audit and submitted indexing requests are documented. Actual indexing remains a follow-up, not a known code defect or a promise of search visibility. The public-response probe can run independently while Google recrawls the pages.
