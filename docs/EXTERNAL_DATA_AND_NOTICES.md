# External product data and software notices (#326)

This inventory describes the application boundary and upstream license metadata.
It is not a legal policy or a certification of compliance. Reviewed against
main `65bd9078d2d5e86415c3f5e9c3d49b89b9c0798e` and the lockfile on 2026-12-30.

## Barcode lookup

The stock, catalog and receipt scan first try the active household's product
match. An external lookup for an unknown barcode is optional assistance with
product details, not a purchase, stock movement or public data contribution.
The scan and review UI identifies Open Food Facts and links to the data source
and its [Open Database License (ODbL 1.0)](https://opendatacommons.org/licenses/odbl/1-0/).

The `lookupEan` service sends a trimmed 7–14 digit UPC/EAN/GTIN-style code to the
fixed Open Food Facts product-detail endpoint, requesting only name and package
quantity/unit fields. Do not pass an account, household, receipt, image, shopping
list or other private record as an external search parameter. Non-numeric input
(including decoded QR URLs), overlong inputs and unsupported code lengths are
not queried. Fetch omits credentials and referrer, rejects redirects, avoids
browser HTTP cache storage, and aborts after six seconds including response
parsing. There is no background prefetch or application retry loop. Unknown or
unavailable results retain the existing manual product entry path. These
properties do not hide the requester IP, browser metadata or cross-origin
request origin from the provider. Provider data is community-supplied and may
be incomplete; the user checks suggestions before saving.

The upstream [API documentation](https://openfoodfacts.github.io/openfoodfacts-server/api/)
requires an identifiable application User-Agent and describes usage registration
and rate limits. At review time the product-detail read limit is 15 requests per
minute per IP, plus service-wide limits. The per-request timeout is not a global
rate limiter. Browser `fetch` does not reliably transmit a custom User-Agent
([browser behavior](https://developer.mozilla.org/en-US/docs/Glossary/Forbidden_request_header));
adding a header alone would not demonstrate application identification. Confirm
an accepted browser identification method or an approved, scoped server integration
before certifying the integration. A large persistent data cache or bulk import
is not necessary for the current interactive scan flow. Consult the provider's
[local-cache guidance](https://openfoodfacts.github.io/openfoodfacts-server/api/tutorials/creating-a-local-cache-of-open-food-facts-data/)
before expanding it. The current v2 product endpoint is supported for backward
compatibility but deprecated; migration to the current endpoint is a separate
compatibility concern.

Upstream [license guidance](https://openfoodfacts.github.io/openfoodfacts-server/api/tutorials/license-be-on-the-legal-side/)
identifies distinct database (ODbL), individual content (Database Contents
License) and image (CC BY-SA) terms. The current integration does not request
product images or publish a catalog from Open Food Facts. In receipt review,
the external lookup can only suggest missing package metadata: it does not
replace the receipt description, quantities or manually entered metadata.
The editable receipt draft records the package source as `barcode` when the
external suggestion is applied; attribution is shown while that source remains
active, including when a draft is resumed. Keep any external
reference dataset, its attribution and provenance apart from private household
records; do not export household records or send them back to the provider to
satisfy an assumed license obligation. Do not build a combined public product
database without reviewing reuse and share-alike requirements and privacy.

## Runtime dependencies and asset inventory

| Lockfile package | Resolved version | Declared license |
| --- | --- | --- |
| @paddleocr/paddleocr-js | 0.4.2 | Apache-2.0 |
| @supabase/supabase-js | 2.121.0 | MIT |
| @tesseract.js-data/deu | 1.0.0 | MIT (npm package metadata) |
| @zxing/browser | 0.2.1 | MIT |
| @zxing/library | 0.23.0 | Apache-2.0 |
| lucide-react | 1.96.0 | ISC |
| onnxruntime-web | 1.24.3 | MIT |
| pdfjs-dist | 6.5.438 | Apache-2.0 |
| react | 19.3.1 | MIT |
| react-dom | 19.3.1 | MIT |
| tesseract.js | 7.0.0 | Apache-2.0 |

Versions and declarations refer to the checked lockfile, not an assertion that
all transitive, binary, bundled code and model notices have been fully audited.
Existing [Paddle attribution](licenses/paddle-NOTICE.txt) and the Apache/Boost/MIT
and runtime third-party licenses are staged by `prepare-paddle-ocr-assets.mjs`.
Publisher model cards for
[PP-OCRv6 tiny det ONNX](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_det_onnx)
and [PP-OCRv6 tiny rec ONNX](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_rec_onnx)
identify Apache-2.0; preserve their notices and model-version/hash provenance.
`prepare-receipt-ocr-assets.mjs` stages the Tesseract worker/core licenses,
worker notice and German language package metadata/readme. The upstream
[Tesseract traineddata repository](https://github.com/tesseract-ocr/tessdata_best)
identifies Apache-2.0; package metadata alone is not model provenance.

Additional assets and services:

- The SVG wordmark and its raster derivatives are documented in
  [brand identity](design/BRAND.md). Landing social imagery derives from that
  artwork; avoid undocumented third-party photographs or private screenshots.
- The application stylesheet loads DM Sans and Manrope from Google Fonts.
  Their upstream [DM Sans](https://github.com/google/fonts/blob/main/ofl/dmsans/OFL.txt)
  and [Manrope](https://github.com/google/fonts/blob/main/ofl/manrope/OFL.txt)
  font licenses are SIL OFL 1.1. Preserve notices if bundled locally. The
  external font request is distinct from locally served receipt OCR models.
- Supabase, Vercel and the configured email delivery provider are hosted
  services; their current plan and data-processing terms need an operator
  review and cannot be certified from package metadata.

The repository currently has no root software license declaration. Existing
third-party license conditions are independent of any future repository license.
Adding a project-wide license, adopting other license terms or publishing an
external dataset requires an informed owner decision and review of the rights
in included material. See [GitHub's repository licensing guidance](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository).

## Dec 31 follow-up: application identity and bounded integration decision

Source review: [current general API authentication and registration](https://openfoodfacts.github.io/openfoodfacts-server/api/) asks for a custom application/version contact User-Agent and an app usage form. The [product detail GET reference](https://openfoodfacts.github.io/documentation/docs/Product-Opener/v2/products/get-product-by-code/) accepts a URL or contact information in that header; the general guide specifically illustrates a contact email. The documented query-parameter override for browser User-Agent appears on certain WRITE endpoints, not the current product-read reference, so do not assume it applies to product reads. Browsers can silently discard the header. The licensing and upstream disclosure are necessary independently of application identification.

### Recommended decision before beta activation

1. A project role mailbox is now verified for receiving mail and the operator has confirmed delivery of its incoming-message notification. It is the proposed app contact, subject to owner approval for disclosure to this provider. The exact address is retained in the private review draft until that approval. Do not use a personal account email. Use the site URL as contact only if the provider accepts it. Complete the provider's registration form with the owner's explicit approval; no app/API secret is required for public READ endpoints.
2. Describe the actual use: Squiroo is a currently free, non-commercial household pantry application at `https://www.squiroo.app`; users explicitly scan numeric product barcodes to fill missing package name, amount and unit. No bulk collection, no searches by private household data, no images sent, no write/contribution calls and no automated product browsing. An app-specific ID and rate policy are requested for **the existing public product-detail GET endpoint**; ask if a browser-specific query parameter is officially accepted for that endpoint or if a server request is preferred. Do not send the form before approval or invent an email address/contact route.
3. If there is no approved browser identification mechanism, a single authenticated read-only endpoint on existing Supabase infrastructure is preferable to a new paid service. Plan exact host/path, digits only, user action only, short timeout, bounded response size, no redirects and no retry on HTTP 429. Use identity header `Squiroo/<published-version> (<verified-contact>)` and only the four required fields. Do not forward cookies, user/session ids, household ids, Authorization headers, raw barcode scans/QR payloads or image/receipt content to OFF. The server sees the authenticated account for access/rate control, OFF receives only the barcode and app identity/network metadata. A global durable limit is required because a proxy concentrates clients onto shared egress; keep it comfortably below the documented 15 product lookups/minute/IP (for example a rolling 60-second limit of 10 total outbound attempts during the small beta, plus a per-authenticated-user rolling limit of 3). Count attempted requests before sending them, including timeouts and errors; a fixed clock-minute bucket could allow bursts at its boundary. Use one atomic operation in existing PostgreSQL with serialized global admission, only short-lived counters/timestamps and no barcode/lookup-history store. Expire per-user limit state as soon as it is no longer needed; never forward user identifiers to the provider. A deployment running on shared provider IPs must also respect upstream 429/503 and stop, not retry or reroute around limits. Fail closed on rate/auth/config problems, permit manual entry offline or without credentials. Document privacy effects; no production function or quota change now.
4. Check whether the operator intends to apply an explicit repository license. Keeping a public repository without a license does not grant general permission to copy/modify/distribute our code, while third-party notices must still be observed. An approved license decision is separate from Open Food Facts attribution and its ODbL conditions. Keep household records private and avoid an aggregated public catalog.

No network/production/provider account changes were made for this follow-up. Next test step after design approval: synthetic request inspection of actual outbound header, strict host/body, timeout, 429/invalid/missing result, global and per-user limit, unauthenticated rejection, no private field forwarding, and existing manual UX fallback on both mobile and desktop. Validate on isolated Supabase only; observe all pay/free-tier constraints. Confirm upstream terms before enabling.

### Official usage form: proposed answers (draft, not submitted)

The [API usage form](https://docs.google.com/forms/d/e/1FAIpQLSdIE3D8qvjC_zRJw1W8OmuHhsWJ_NSckiiniAHlfaVwUZCziQ/viewform) was followed from the official API introduction on 2026-12-31. The visible first page requires an email and offers topic choices; later pages and their requirements remain unverified. Draft answers for owner review:

- Email: the verified project role mailbox (exact value in the private review draft; no personal address).
- App/topic: Squiroo; food waste prevention / household pantry management (choose `waste` where the form asks for a topic).
- Site: `https://www.squiroo.app` (if requested).
- Use description: Squiroo is a free, currently non-commercial web app for managing household food inventory and reducing food waste. Users explicitly scan a product barcode. If local product data is missing, we request the public product detail endpoint to suggest the product name and package quantity/unit. Only a numeric product code is sent for this lookup. We do not send photos, receipts, account/household data, or other private records. We do not write to Open Food Facts, crawl products, run searches in the background or build a bulk product database. The user validates the suggestion before saving it to a private household inventory.
- Application identification question: The app is a browser-based PWA; Chromium can disregard a User-Agent set in a fetch call. Is there an officially supported app identification method for product-detail GET requests from a browser, or should we make them through an authenticated server endpoint with `Squiroo/<deployed-version> (<project-contact>)` as the User-Agent? We intend to stay below the published rate limit and will not retry a rate-limited request.

The [official contact guidance](https://openfoodfacts.github.io/openfoodfacts-server/api/tutorials/get-in-touch-with-openfoodfacts/) lists `reuse@openfoodfacts.org` for data questions and identifies its API discussion channel as another route. A separate message would also require owner approval. Do not create a contribution account, include credentials in a GET, sign in to a third-party form, or submit the draft unless authorized. The read-only integration does not need a contribution token. The API introduction asks for a review of the terms and ODbL wiki before use; these two linked pages could not be verified in the public document retrieval pass because the sites returned automated-access protection pages. Access the actual terms through an ordinary browser or ask the provider; do not infer acceptance or compliance from the accessible API and licensing tutorials alone.

A synthetic loopback HTTP check using Chromium headless shell (desktop and mobile-size contexts) returned HTTP 200 in both cases but the server saw the regular browser User-Agent instead of the custom `Squiroo/0.1.0 (<project-contact>)` header supplied to fetch. This confirms custom browser header assignment is not sufficient in the tested engine; it does not prove that every browser or an officially documented provider mechanism behaves identically. No external API received this test.

The official API currently recommends v3.6 for new integrations and still supports v2 for backward compatibility. Keep the existing v2 integration compatible in this local draft; any switch to v3 should preserve the four requested fields, validate its actual response shape on the provider's documented staging host, and avoid sending real household scans during tests. No provider API call, registration, account creation, paid service, or production configuration change was made by this follow-up.
