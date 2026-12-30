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
