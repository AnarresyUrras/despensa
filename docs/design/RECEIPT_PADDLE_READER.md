# Experimental local receipt reader

PaddleOCR is the default receipt reader after the user confirms a photo. A compatible build uses PaddleOCR.js 0.4.2 with its official worker and matching ONNX Runtime Web 1.24.3, PP-OCRv6 tiny detection/recognition, one WASM thread, batch size 1, and an image copy bounded to 1536 pixels on the longest side. The original photo is never replaced. Detection polygons are grouped into rows before passing text into the same receipt parser and reconciliation rules.

The alternative result is a preview, not a purchase. Switching requires explicit selection; the earlier OCR and edited review remain recoverable, including through draft reload. Cancellation, timeout (90 seconds), unsupported browsers, model failures and empty results preserve the existing review. The SDK worker is terminated on completion/cancellation to release its WASM memory. No receipt is uploaded, and no external OCR request is used. Physical handset and camera compatibility, including memory and latency, still require verification.

## Build and hosting

`npm run build` and `npm run dev` prepare verified, pinned official model archives (6,318,080 bytes combined), official worker (~11 MB) and matching JSEP WASM/module (~25 MB WASM). `scripts/prepare-paddle-ocr-assets.mjs` verifies SHA-256 and model sizes before publishing the local manifest. The model archives are fetched only by the build process from the publisher's documented asset host, never by OCR clients; a verified local cache can instead be supplied with `PADDLE_OCR_MODEL_DIR` (files named `PP-OCRv6_tiny_det.tar` and `PP-OCRv6_tiny_rec.tar`). A failed asset preparation leaves the regular app build usable and marks the alternative unavailable. Set `VITE_PADDLE_OCR=false` to explicitly disable it at build time. GitHub Actions requires verified assets automatically; local validation can require them via `PADDLE_OCR_REQUIRE_ASSETS=true`. Do not count a skipped alternative reader test as a verified reader.

### Reproducible CI model cache (#328)

CI, Cloud E2E and the isolated V2 validation workflows restore an exact GitHub
Actions cache of the two public Apache-2.0 model archives (about 6.3 MB before
compression). The cache is outside the public directory and contains only the
two named files; no runtime/worker, credentials, receipts, or household data are
cached. Its OS-scoped key includes the hash of
`scripts/prepare-paddle-ocr-assets.mjs`, which pins the model names, sizes and
SHA-256 hashes. There are no prefix/old-version fallback keys. The official
cache action is pinned to a verified release commit.

Every preparation revalidates the bytes, whether they came from existing build
output, a runner cache, or the official model host. An absent, corrupted or
non-regular cache entry is ignored; the script requests the same pinned model
from the publisher, retrying transient network failures, HTTP 429 or 5xx once
with a bounded timeout. A publisher checksum mismatch is a hard integrity
failure, never a reason to use another source. Explicit local imports through
`PADDLE_OCR_MODEL_DIR` remain strict; they do not silently contact the publisher.
`PADDLE_OCR_CACHE_DIR` is an optional advisory read-only model directory.
Availability is reported as true only after both model archives, the SDK worker,
ONNX runtime and license files have passed preparation. CI still fails when
verified assets are unavailable, even if a cache service restores no files or
fails to save them. All existing test/build steps and authentic V2 checks remain
required.

A cold run stages and verifies the archives before saving only those generated
files. A warm run logs `from runner cache` and does not request the model host.
Later builds in that job use verified existing output. A corrupt cache can be
recovered for the current run by refetching from the official host. GitHub
cache entries are immutable; if that exact cache is corrupt, delete only the
affected `squiroo-paddle-models-v1-...` entry in Actions → Caches, then rerun the
cold workflow. A failed asset-preparation step or missing model cannot be used
to seed a cache. Later application test/build failures do not change the already
verified archives. Cache eviction, scope restrictions (e.g. PRs from forks) and
failed saves can still cause a later cold run; no source availability is guaranteed.

When updating models or the SDK, verify the publisher/license and independently
check the new archive sizes and hashes; update the pinned constants, staged
worker/runtime hashes, versioned output and cache action's exact file paths
together, preserving the existing notices. The script hash creates a new cache
key automatically. Review the [GitHub cache trust and scope rules](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching).
Use `npm run test:ocr-assets` for deterministic cold, warm, corrupt, strict
import and retry cases. Confirm both the cold and warm GitHub Actions logs
before considering the hosted cache validated.

No model, runtime or SDK JS is requested on app startup. The small same-origin availability manifest is checked only after the user confirms a receipt photo; inference assets load then, never on app startup. Tesseract is run once only if PaddleOCR is unavailable or fails to return readable text, or after explicit user selection. A readable but incomplete Paddle result does not launch a second engine automatically. No new external runtime origin or secret is required. The previously existing font behavior is unchanged. Generated assets are versioned, ignored by Git and ESLint, and not in the app's static shell precache. Third-party license notices accompany staged assets: `docs/licenses/paddle-NOTICE.txt`.

## Validation and known limits

A slightly tilted square **synthetic** receipt in mobile Chromium displayed six expected rows, including deposit, the correct NORMA retailer and €13.83 total; the date was absent and remained absent. Explicit selection and restoration worked, and the outbound guard saw no unexpected network contact. This is not a benchmark of the user's real camera photo. Browser-only Wasm inference may still fail on lower-memory devices. Keep Tesseract/manual editing available and do not claim improved accuracy until a physical handset comparison is completed.

## Adaptive detail and local perspective recovery

If the first pass does not reconcile, its detected boxes may yield an alternate
text based on the individual left-row top-edge direction and a unique distant
price box. Ambiguous or competing matches are not repaired. A printed product
price can be associated with an immediately following quantity line only when
the printed quantity × unit price equals that observed price. No missing price
is inferred. If the standard reading and this candidate are incomplete, one
second pass uses a fresh image copy bounded to 2048 pixels and detector limit
1280. Candidates are compared as whole receipts; a reconciled explicit printed
total, existing header evidence, previously recognized names/amounts and known
quantities must be preserved. Otherwise the earlier draft remains selected.
The alternative preview's local diagnostic disclosure shows stage measurements,
box and parsed line counts, and optionally the recognized text (including
non-selected candidates). Raw text may contain private/payment data; it is not
sent automatically. Both passes remain under the same cancellation/timeout cap.

Synthetic variable-perspective geometry re-associated six printed amounts from
three parsed rows, and a private small-print/blur benchmark improved four parsed
rows at the original 1536/736 limits to six at 2048/1280. This does not establish
accuracy on a real handset or any actual receipt photo.

Existing saved receipt drafts restore their prior reader, chosen recognition and manual corrections rather than automatically re-reading the photo. The user can explicitly compare Paddle stages or try Tesseract and choose the preview; restoring the original reading retains independent edits.
