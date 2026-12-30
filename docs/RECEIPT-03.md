# RECEIPT-03 (#111): OCR performance and repeatability baseline

## Scope and status

This is the measurement-first delivery of RECEIPT-03. It introduces gallery
import, local per-attempt diagnostics, reproducibility benchmarks and a fast
default recognition strategy. It is not evidence that accuracy or latency
acceptance criteria have been met on a real device.

## Recognition workflow

- Capture a photo or choose an existing JPEG/PNG. Gallery imports validate MIME
  type, signature, encoded size (48 MiB) and decoded dimensions (24 MP).
  The dimension limit is checked after decoding; it is not a bound on peak
  decoder memory. The original File remains in the temporary scan session.
- Prepare a bounded OCR image (4 MP and 4096 pixels per side when supported
  by the browser). Preserve the original for review and later sharing.
- Default fast strategy: PSM 6 with text and block output. Return a nonempty
  result even if the parser cannot reconcile the receipt. An empty or failed
  recognition can trigger one basic recovery pass on a fresh worker.
- Advanced strategy: retain the previous conditional multi-pass OCR and
  localized numeric retry for explicit benchmarking. It is not automatically
  invoked after a readable fast result, and the benchmark does not replace
  the review draft. Existing retailer parsers and confirmation safeguards
  remain in use.
- Workers are created and released per recognition attempt; worker reuse is
  intentionally deferred until measurement justifies the lifecycle complexity.

## Manual mobile benchmark

Use a private JPEG or PNG of each NORMA, Lidl and REWE receipt. Keep the same
original file for each comparison. Do not commit the files or raw receipt text.

1. Open the receipt scanner, choose **Aus Galerie auswählen**, select the file
   and accept it with **Foto übernehmen**.
2. Record the initial draft and **OCR-Diagnose**. Check the original receipt
   for correct retailer, date, total, product lines, amounts and false positives.
3. Run **Wiederholbarkeit testen**. The initial result counts as run one; two
   additional attempts use the identical File and the fast strategy.
4. Run **Erweiterten OCR-Benchmark starten**. Three independent advanced
   attempts use the identical File. The first successful attempt becomes the
   reference; failed attempts still count towards the three runs.
5. Use **Diagnose kopieren** and **Benchmark kopieren** to copy the complete
   JSON reports. The technical JSON is collapsed by default; if clipboard
   access is unavailable, select the JSON in the read-only text field and
   copy it manually. Keep reports private. Repeat with a fresh camera capture and
   distinguish initial/cached asset conditions when recording measurements.
   Never confirm a purchase merely to test OCR.

Compare total duration, worker initialization, image preparation, recognition,
pass count and cleanup. The `parse` stage measures processing inside the OCR
service, not all subsequent UI parsing/rendering. A new worker per run does not
imply a cold asset cache. Timing summaries include successful measured runs
only; consider failures and their durations separately. Raw/draft match flags
compare within each strategy, not against ground truth or the other strategy.
The report contains aggregate receipt information (including retailer and
amounts), but not raw OCR text or filenames; treat it as private. There is no
external diagnostics telemetry. OCR assets are served by the application, not
a third-party runtime CDN.

A benchmark does not replace or select a different purchase draft. Advanced
per-item accuracy and comparison with the fast draft still require additional
review tooling or controlled private evaluation. Cancellation discards the
unfinished report; existing completed reports remain available in the session.

## Validation and release limitations

Run the full Vitest suite, lint, lint contract tests, module boundary audit,
production build and diff checks. Record actual results for the current PR head.
The two earlier cloud integration setup timeouts must be investigated or
retested successfully before merge. No database migration is introduced.
Local OCR asset delivery adds a pinned German language-data package.

If the measurement-first delivery is merged for production mobile testing,
record that explicit scope/validation exception in the PR and use `Refs #111`.
Keep #111 open until measured performance and accuracy, advanced draft review,
worker reuse decision, remaining acceptance criteria and deployment checks are
resolved. Do not claim real-device validation before collecting actual results.

## Local OCR assets

Install the pinned `@tesseract.js-data/deu` dependency and commit the updated
`package-lock.json`. `npm ci` installs the locked versions. `npm run dev` and
`npm run build` automatically stage the worker, the six Tesseract 7 core
variants and the German `4.0.0_best_int` model in `public/ocr/`. Vite copies
these files to `dist/ocr/`; generated binaries must not be committed. License
notices are copied alongside the assets. The runtime keeps the same model
and recognition strategy; only asset delivery changes.

Use the npm scripts rather than invoking Vite directly. The preparation fails
if any required asset is absent or empty. `npm run test:ocr-assets` checks the
asset contract and worker options with fictional fixtures. On upgrades, review
the core variants and model before changing the pinned dependencies.

Verify `dist/ocr/` after a production build. With a fresh browser profile,
inspect the network requests while scanning a fictional receipt: the worker,
core and language assets must load from the application origin, with no CDN
requests. Confirm that a real Android browser can initialize and recognize a
receipt. This change is not a guarantee of offline use or a fix for every
worker initialization failure.

## Release-transition and capture regression (#256)

The production report from a physical Android device was `OCR_INIT`,
`worker-import/type`, zero recognition passes; preparation succeeded from
3072 × 3072 to 2000 × 2000. It did not establish the underlying browser
exception or error URL (the report intentionally contains no private data).

We reproduced the exact diagnostic in the actual built PWA (Chromium mobile
device profile with the service worker active): after the old shell loaded,
the deployment's hashed Tesseract import was made unavailable. Its generated
chunk imported the hashed main bundle, so a newer build can remove the
previous chunk even if the Tesseract dependency version is unchanged. The
request returned 404 and the OCR report matched the reported stage and
failure type, with zero OCR reads and identical dimensions. This is a
verified failure mechanism, not proof of the particular physical phone's
network response.

The engine facade (about 17 KB minified in the previous split chunk) is now
loaded eagerly with the shell. The worker, WASM core and German language
model continue loading only on demand from the existing local `/ocr/`
paths; no OCR or photo processing is performed during initial app load.
Neither the recognition strategy nor its validation is relaxed. There is no
new remote request or forced reload. Temporary local receipt recovery is
described below.

In a newly built PWA, after loading the shell with service worker active,
removing all of that deployment's hashed JavaScript files still allowed
recognition of a generated 3072 × 3072 fictional receipt: 2000 × 2000 input,
one actual read, confidence 94, worker initialization and cleanup succeeded
(937 ms in this run). The permanent browser regression denies delayed JS
asset requests after the shell has loaded and checks the real OCR result and
unchanged demo records. The existing authenticated v2 receipt flow continues
to test end-to-end review and purchase persistence.

Capture and gallery confirmation now stop the active stream immediately,
remove the live video and focus a visible captured-photo heading. The bounded
preview and main actions fit the narrow viewport; quality warnings appear
after the actions. Retake opens a new stream only on request, and cancellation
retains the original. Late stream acquisition and encoding/validation results
are ignored or cleaned up; no write to household data occurs until confirmed
through the existing review workflow.

The real-device PWA must still be refreshed to load the new release and
checked on the actual Android phone. Synthetic camera and mobile Chromium
verification are not a physical camera test. On future engine/core upgrades
verify compatibility across deployments and the cached shell, and do not
assume every possible OCR initialization failure is caused by a stale chunk.

### Review UX and local session recovery

The technical diagnostics, repeatability/advanced benchmark and comparison
tools are collapsed by default in a labelled Advanced OCR tools disclosure.
The recognized lines and total, any missing retailer/date/total, and primary
review action are shown before those tools. The user can reveal the original
photo while reviewing, and the normalized purchase form groups line inputs,
shows the expected total near the top and the calculated difference before
confirmation. A recognized-but-incomplete receipt remains editable; low OCR
confidence or repeatability is not evidence that the suggested amounts are
correct.

A single unfinished receipt per account and household is stored on the
current device in a separate IndexedDB database with 24-hour inactivity
expiry (cleaned on subsequent receipt-storage access). Demo has its own key.
It includes the original file, phase, OCR result/diagnostics/comparison
reports, manual review inputs and the same normalized purchase/operation ID.
The scanner checks the local draft after initial account/household readiness
and after a verified reconnect resets the household UI. It restores the
captured image or review rather than opening a new camera or rerunning
successful OCR. Review edits queue their complete snapshot before paint; there
is no delayed debounce. A failed local write is retried on backgrounding.
Malformed or obsolete drafts are discarded only in their own scope. An interrupted unfinished OCR can run again on the
same original. Explicit discard and confirmed sign-out remove the local
draft. User-selected retake clears the old preparation when starting over.
No receipt image or diagnostic is uploaded; outbox data still contains only
the existing purchase operation. Confirmed rows and durable pending state
remain authoritative, and a restored draft never submits automatically.

Real-browser reload tests cover the captured preview, completed OCR and edits
with fictional data; the authenticated v2 receipt regression also checks the
same purchase ID and reviewed input after an offline/online reconnect and
reopening. Physical Android
backgrounding/app eviction must still be verified, and browser storage
eviction/quota/private-mode failures cannot be prevented by a web app.

### Long receipts and store-specific OCR parsing

The default Paddle reader is preserved for ordinary receipts. A substantially
incomplete long receipt may automatically be compared with the local adaptive
Tesseract reader; a contradictory retailer, date or total is never silently
substituted. The original reading remains available for comparison. An engine
loading failure still permits the user to retry Paddle on the same captured
photo, without repeating capture.

For a tall, unfinished receipt with an independently recognized printed total
and a stable right-hand price column, the adaptive reader can reread separate
description and price columns using observed geometry. A bounded number of
ambiguous cells may be reread, but an amount is never inferred from the
difference to the receipt total. The candidate must contain an exact sum of
independently read prices. Names are associated spatially; quantity and
unit-price details are used only when their arithmetic independently agrees
with the printed amount. Remaining uncertain names are blank, editable rows
marked for review, not invented products or a reconciled purchase. Neither
engine writes household data automatically.

The DM adapter recognizes the currency-before-total format and numeric VAT
suffixes only in its store-specific context, while PAYBACK loyalty summaries
are excluded from merchandise. Synthetic browser regressions cover long
receipts and numeric VAT on mobile and desktop. No real household receipt,
photo or recognized private data is included in source or fixtures.

### Measured purchase lines (#305)

When a measured quantity and its explicit rate unit reconcile to the printed
line price, normalized receipt review proposes one package with the actual
weight/volume in grams/millilitres. Conflicting or absent OCR measurements
remain unfilled and editable. Linking a catalog product never replaces an
explicit or edited measurement with its package default. Review and promotion
entry accept kg/l as well as g/ml/pieces, normalize the decimal at the write
boundary, and preview the comparable price per kg/l/piece. A restored, edited
receipt draft retains the unit the user entered; no confirmed historical lines
are automatically altered. Global basket coupons are not allocated to products.

### Location selection (#307)

Storage options in purchase review are grouped by their explicit kitchen wall
assignments. Groups and displayed names within each group use locale-aware
natural alphabetical ordering; locations outside the plan remain available in
a final sorted group. Shared locations appear once under their combined walls.
This is presentation-only; the option values remain canonical location IDs.

### Measured-rate punctuation and repeatable recovery (#308)

Measured detail rates with explicit mass or volume units accept either decimal
separator, provided both dimensions and the independently printed line amount
agree to the cent. This does not broaden the general line-price or total grammar.
A column draft may reuse a missing measured detail only from a confident
same-row full-frame name, price and adjacent compatible rate; otherwise leave
it unset for review.

An extremely low subtotal/printed-total ratio can trigger Tesseract even when
Paddle produced few text lines. A recoverable failure or severely incomplete
alternate gets at most one automatic fresh attempt. Balanced receipts skip
unnecessary alternate OCR; incomplete previews remain available for a deliberate
same-photo retry, without replacing the user's primary draft or stronger evidence.

### Reuse confirmed purchase metadata (#313)

New receipt reviews recognize unique normalized exact names and confirmed
retailer-specific descriptions from existing linked purchase lines. A conflicting
association (including a removed product) remains unassigned. The existing
product, valid default location and stable package size are suggested, while
explicit current receipt measurements and resumed/manual edits take precedence.
Different historically purchased sizes require new evidence instead of assuming
an old weight. Missing counts still require explicit confirmation. A deliberate
package barcode scan reuses an existing product or requests package metadata
from the existing barcode lookup; it never creates or saves a purchase itself.
