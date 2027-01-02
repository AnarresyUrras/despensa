# Third-party data and redistribution review (#326)

**Technical checkpoint:** 2027-01-02, code baseline `363c295` plus this change.
This is engineering evidence and a list of decisions for the owner, not a
published privacy statement, an app licensing grant, approval from an external
provider, or a legal compliance certification.

## Open Food Facts: current use and bounded hardening

| Entry point | Local and external behavior |
| --- | --- |
| Pantry barcode entry | The household's existing catalog/stock wins. For unknown codes, request suggested product name and package measurement; review before adding stock. |
| Offers/catalog barcode entry | Normalized catalog match opens the existing product, including a product added while lookup was pending. Otherwise propose a name/package for review. |
| Purchase / receipt review | Explicit scan of a new product's package; known catalog barcode associates locally; unknown barcode can suggest package size/unit. A manual or receipt-derived size remains authoritative. No automatic purchase or stock write. |

The browser service uses a single GET to the established
`world.openfoodfacts.org/api/v2/product/{code}.json` endpoint. Only syntactically
valid 8–14 numeric characters (leading zeroes retained) and the four returned
fields used in the app are requested. Brand and image fields are not fetched.
An OFF response is untrusted: the name and normalized package metadata are
suggestions, not guaranteed facts. No data is sent back to OFF.

The request omits credentials and the referrer, rejects redirects, and does not
use the HTTP cache. The browser/network still exposes ordinary connection
metadata such as IP and browser headers; the CORS origin may also be sent. Do
not describe this as anonymous, private local-only lookup, or promise any OFF
log-retention period. The source's API documentation itself describes
IP-dependent country inference for optional localized values. No photo, receipt
line, address, email, household ID, authentication token, price or stock count
is part of this request. The source and ODbL link are shown in the scanner; a
successful proposal is identified in the stock/catalog/receipt review. This
does not replace the independently reviewed privacy notice in #320.

The client aborts after six seconds including the response body, avoids a
request offline, shares concurrently outstanding requests for the same code,
and has a conservative 12-request rolling minute budget per loaded page.
HTTP 429 and 503 pause further requests for at least one minute (and longer if
a readable valid Retry-After header specifies a longer interval). There are no
automatic retries, background queue, bulk search, or saved provider-response
cache. Completed requests are not retained; manual entry remains available.
A refusal or interruption is not the same as a confirmed unknown product.
The UI therefore reports unavailable data rather than asserting the code
does not exist. Tests use synthetic responses and block every real external
request.

**Limitation:** the client budget is not an enforceable rate limit shared
across browser tabs or devices on a single IP. It does not replace the
provider's published limit. The current [official API documentation](https://openfoodfacts.github.io/openfoodfacts-server/api/#rate-limits)
states 15 product-read requests/minute/IP, 10 search requests/minute/IP and
an additional global limit. These limits can change; recheck before beta.
The same guide identifies v2 as supported but deprecated and v3 as preferred
for new implementations. Preserve the existing endpoint in this bounded
change; evaluate v3 with synthetic and authorized staging tests separately.

### Gate still open: how to identify Squiroo to OFF

The official [API guide](https://openfoodfacts.github.io/openfoodfacts-server/api/#authentication)
requests an application-specific User-Agent with version/contact, and the
[API usage form](https://openfoodfacts.github.io/openfoodfacts-server/api/#before-you-start)
to tell the project about API usage. Its
[read endpoint](https://openfoodfacts.github.io/documentation/docs/Product-Opener/v2/products/get-product-by-code/)
documents an app/version plus URL or contact format. The existing browser GET
cannot reliably set an app-specific User-Agent: Chromium still drops the
custom header in Fetch requests, as described in
[MDN's browser compatibility note](https://developer.mozilla.org/en-US/docs/Glossary/Forbidden_request_header).
The [write endpoint](https://openfoodfacts.github.io/documentation/docs/Product-Opener/v2/products/post-cgi-product_jqm2.pl/)
documents a body parameter for this situation, but the read endpoint does not
document an equivalent query parameter. We must not assume a write-only
mechanism identifies read traffic.

Recommended sequence before widening automatic barcode use:

1. Ask the owner to approve use of the already-public application URL and
   a dedicated approved contact as the application identity. Prepare the usage
   form or a short clarification for OFF (read only, exact fields, low volume,
   household-private confirmations). Do not submit a form, create an account
   or send contact details without approval.
2. Ask OFF to confirm a supported browser identification mechanism for product
   reads. If accepted, implement it without new providers. If not, prefer an
   explicitly approved server-side relay in the existing Supabase service
   rather than relying on a browser header that may be stripped. Verify
   actual plan/quota/privacy implications first; no additional subscriptions.
3. The relay would receive only the barcode plus normal authorization of the
   request to Squiroo, perform a read-only fixed-host call with a server-set app
   UA, never forward the user's authorization or personal metadata upstream,
   impose a shared rate/cooldown and bounded timeout, retain no request history
   or provider-response cache, and return only the permitted fields. It must
   not accept arbitrary URLs/hostnames, and must fail closed on invalid input.
   The shared egress budget needs provider agreement; avoid claiming that a
   distributed Edge Function in-memory limiter provides an IP-wide guarantee.
4. If identity/permission is unresolved, do not widen automatic lookup in beta;
   known local barcodes and manual entry can remain independent of it. Propose
   a controlled disable switch if a provider requests suspension, rather than a
   workaround or a replacement provider.

This change does **not** solve the provider identification issue, alter a
provider setting, make live OFF calls for testing, or grant authorization to
upgrade a service.

### ODbL scope, privacy and provenance

The [OFF documentation](https://openfoodfacts.github.io/openfoodfacts-server/api/#before-you-start)
distinguishes the database (ODbL), individual contents (Database Contents
License) and product images (Creative Commons Attribution ShareAlike).
Our lookup does not ingest images. The [OFF reuse summary](https://support.openfoodfacts.org/help/en-gb/12-api-data-reuse/94-are-there-conditions-to-use-the-api)
also cautions about combining databases. The full OFF terms URL is
[Terms of use](https://world.openfoodfacts.org/terms-of-use); direct access to
that page was unavailable from the research connector, so a separate terms
and privacy-policy check remains outstanding.

The [ODbL 1.0 text](https://opendatacommons.org/licenses/odbl/1-0/)
has notice requirements (§4.2–4.3), sharing and access obligations for certain
publicized derivatives (§4.4–4.7), and distinguishes independent collections
and internal use. Repeated extraction of individually small portions can still
be substantial (definitions §1). Auth protection is not a blanket exemption
from those obligations. Do not frame the license as a reason to publish
private household inventory, and do not assume private end-user data becomes
open data merely because a product name originated in OFF. Review cumulative
reuse and the actual sharing arrangement with the rights holder/legal reviewer
before scaling or exporting an aggregated product database.

There is currently no global public product catalog or OFF mirror. Confirmed
name/barcode/package evidence is stored using the app's existing household
records; the receipt draft tracks whether its proposed package came from a
barcode, but the current persistent product schema does not record per-field
OFF provenance. Do not retrospectively mark every product with an EAN as
OFF-derived. No data model or migration changes here. For future substantial
reuse, design an independently licensable, separated provider-data layer with
source URL/code/version and retrieval date, explicit field origins and a
clear distinction between raw values and user-confirmed overrides. Keep
household IDs, purchase dates/prices, stock, location, recipe/receipt
attachments and personal records out of any public dataset; record any export
rights/conditions as part of #321. Do not create a publicly licensed product
database or persist a general cache before that design is reviewed.

## Software and asset notices

### Current dependency and asset inventory

The exact project lockfile is the source of package versions; the older
[dependency inventory](DEPENDENCIES.md) is a historical audit, not the current
version list. Direct browser dependencies at this checkpoint:

| Package | Locked version | Package-declared license |
| --- | --- | --- |
| @paddleocr/paddleocr-js | 0.4.2 | Apache-2.0 |
| @supabase/supabase-js | 2.121.0 | MIT |
| @tesseract.js-data/deu | 1.0.0 | MIT (wrapper; model data separately Apache-2.0) |
| @zxing/browser | 0.2.1 | MIT |
| @zxing/library | 0.23.0 | Apache-2.0 |
| lucide-react | 1.96.0 | ISC |
| onnxruntime-web | 1.24.3 | MIT |
| pdfjs-dist | 6.5.438 | Apache-2.0 |
| react / react-dom | 19.3.1 | MIT |
| tesseract.js | 7.0.0 | Apache-2.0 |

The new build-time notice staging reads every non-development lockfile
entry, verifies the installed version, copies notice/license bytes from
that package and includes exact-known supplementary notices already in the
repo. It generates `public/third-party-notices/index.html` plus
`manifest.json` and the copied notices during dev/build; the generated
directory stays out of Git. The app footer links to this same-origin
noindex page. No external frontend dependency or license download occurs.
It is an inventory of possible runtime/transitive dependencies, *not*
a claim that every optional or server-only dependency is emitted by Vite.
It intentionally records unresolved notices instead of filling gaps with
invented copyright wording.

Local inventory: 67 non-dev entries, 53 with notice files, 10 optional
platform packages not installed, three with missing standalone notice files,
and one with a model notice but an unresolved npm-wrapper notice:

- `@napi-rs/canvas-linux-x64-gnu@1.2.1` (MIT): optional Node/native dependency
  of PDF.js, present in the local build environment, not declared to be a
  browser asset. Verify emitted distribution and upstream notices before using
  native distribution.
- `guid-typescript@1.0.9` (ISC): transitive ONNX dependency;
  [upstream repository](https://github.com/NicolasDeveloper/guid-typescript)
  and exact npm package metadata were verified, but a standalone matching
  license/notice file is absent. Resolve the matching notice or confirm
  non-emission before claiming complete distribution compliance.
- `tr46@0.0.3` (MIT): Node-fetch transitive dependency, exact installed
  package references [upstream](https://github.com/Sebmaster/tr46.js).
  Standalone notice absent; exact historical source/actual emission needs
  verification.
- `@tesseract.js-data/deu@1.0.0`: package wrapper metadata declares MIT and
  contains no standalone MIT notice. The browser OCR stage only copies the
  compressed model and package documentation, not the wrapper executable.
  [naptha/tessdata](https://github.com/naptha/tessdata) identifies
  `4.0.0_best_int` as the integerized Tessdata Best; both its repository and
  [upstream model source](https://github.com/tesseract-ocr/tessdata_best)
  identify Apache-2.0. This release adds their model-specific attribution and
  a copy of the Apache license text rather than silently treating the model
  as MIT. Keep the wrapper question separate.

| Asset | Evidence and obligations |
| --- | --- |
| PaddleOCR tiny det/rec ONNX models | Pinned official archives/hashes in [staging script](../scripts/prepare-paddle-ocr-assets.mjs); publisher's [detector](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_det) and [recognizer](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_rec) cards identify Apache-2.0. Existing [Paddle notice](licenses/paddle-NOTICE.txt) and accompanying Apache, ONNX Runtime MIT/third-party, clipper and OpenCV/js-yaml notices are preserved. No model changes here. |
| Tesseract.js worker and core | Local OCR asset stage copies the exact Tesseract.js and core licenses and the worker's license file. Preserve these notices and the language-model notice above. |
| DM Sans, Manrope | Locally staged unmodified font files with [pinned upstream provenance and SIL OFL license files](../public/fonts/README.txt); [Google Fonts repository](https://github.com/google/fonts) explains redistribution subject to font terms. Do not strip the copyright/notice text or relicense fonts as app source. |
| Icons and brand | Lucide package declares ISC and has its original notice; Squiroo logo/favicon/app icons are project assets. Owner must decide source/brand licensing; no trademark registration/ownership conclusion from icon existence. |
| Welcome screenshots and sample data | Actual app local-mode synthetic screens, recorded in [SEO-02](SEO-02.md); no personal household or protected third-party product imagery in these generated examples. |
| Receipt/recipe PDFs, photos, user-supplied links and flyers | User material is private workflow input, not a grant to republish. PDF.js and OCR run in the browser; saving a chosen attachment to the authenticated household is distinct from OCR. The authorized newsletter pilot (#334) is complementary and has its own source permission/retention gates; do not copy source flyers or newsletters into the public repo. |

MIT/ISC/BSD/Apache software generally has notice-preservation obligations;
the license text for each package governs. Apache NOTICE files, the rest of
the original license text and font-specific restrictions must travel with
the applicable redistributed files. An npm license field alone is not proof
of the terms governing embedded third-party code or model weights. The
staged index is a better distribution record, but remaining notice gaps and
exact shipped-asset composition must still be reviewed. Run
`npm run build` and inspect the generated manifest after any lockfile update.

### Other external services

Vercel hosting and GitHub source/build infrastructure, Supabase's
configured Auth/database/Storage/Realtime/Edge Function endpoints and Resend
opt-in restock/maintenance email are not redistributable product data sources.
Use their service terms, privacy/processor and quota reviews in #320/#325,
not the software license of the Supabase JavaScript client, to assess those
hosted services. Existing [privacy inbox notice source](PRIVACY_INBOX_NOTICE.md)
and [newsletter pilot](NEWSLETTER_OFFERS_PILOT.md) document separate ingestion
paths; no changes to those or their credentials here. Paddle model CDN access
is build-time with pinned hashes; normal receipt recognition loads
same-origin models and scripts, not a remote inference service. The new
notice page and scanner links do not automatically load those external
websites.

## Owner decision: repository licensing

There is no top-level LICENSE file at the reviewed revision. Public GitHub
visibility is not a general copyright license: [GitHub's own guide](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository)
explains the default position, including the platform-specific ability to
view and fork public repositories.

The app being free to use and the repository being publicly visible do not
settle how others may redistribute the source. Suggested choices to discuss
rather than install now:

- **Keep the present position** while the owner decides what code/brand rights
  to grant. This is the least irreversible choice; do not represent it as open
  source or publish a new license without assent.
- **MIT**, if the goal is broad reuse including commercial redistribution
  and fewer downstream obligations, subject to retaining the notice
  ([OSI license text](https://opensource.org/license/mit)).
- **AGPL-3.0**, if the owner expressly wants network-service modifications to
  carry corresponding-source obligations for remote users under its terms.
  Review compatibility and scope with the actual dependencies and rights holders
  ([GNU license text](https://www.gnu.org/licenses/agpl-3.0.en.html)) before
  adopting a network-copyleft license.

Selecting a source-code license does not decide the terms of private user
data, the OFF database, third-party notices, fonts, or the brand. Exclude
materials the owner cannot license; determine contribution policy before
welcoming third-party contributions. No top-level LICENSE, copyright
assignment, terms of service, privacy notice or trademark grant was added.

## Validation and release scope

The implementation is reversible without schema changes. The owner must
approve the release; no provider contact/configuration, production requests,
repository licensing or account changes are required for its local tests.
The remaining identity/reuse/legal/notice checks stay open on #326.

- Unit tests cover the actual lookup deadline (response and body), zero
  network for invalid/offline scans, bounded requests, cooldown, concurrent
  deduplication and unavailable/malformed responses.
- Stock/catalog/receipt integration regressions cover known-barcode local
  matching, manual evidence priority and no automatic purchase/stock write.
- Notice staging tests cover exact bytes, lockfile scope/version guards,
  unresolved packages and no unexpected package files in the static output.
- Built Chromium desktop/mobile scanner journey uses a mocked GET, verifies
  source links/field list and absence of authorization/cookies/referrer, and
  proves unavailable-code manual fallback without changes to the demo record.
  It also checks the generated notice page exists in the actual served build.
- No physical mobile camera, live OFF query, live production provider rate,
  or browser-wide/IP-wide limiter test is claimed.
