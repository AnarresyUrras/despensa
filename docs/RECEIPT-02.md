# RECEIPT-02 (#94): Retailer parsers and local OCR improvements

This document describes the enhancements to [RECEIPT-01](RECEIPT-01.md).
The earlier MVP document describes the initial implementation, not the current
OCR and parser capabilities. The original capture/review/confirmation contract
and privacy requirements remain applicable.

## Processing pipeline

- `cameraService.js` prefers a native JPEG still when the browser supports
  `ImageCapture` and the result passes size checks; otherwise it uses the
  existing video-frame Canvas capture. A 12 MP target is not a guarantee.
- `photoQuality.js` analyzes a reduced copy of the image and provides advisory
  warnings. `ReceiptCapture.jsx` retains the original photo for review/sharing.
- `receiptImagePreprocessing.js` limits the enhanced image to four million
  pixels and a maximum side of 4096 pixels. `receiptGeometry.js` optionally
  detects and rectifies light paper; ambiguous contours fall back to a full
  image. Enhancement uses grayscale and percentile contrast stretching.
- `ocrService.js` uses one German Tesseract worker, at most three full reads
  (PSM 6, 4, 3) and at most one localized PSM 7 numeric retry. Confidence and
  receipt consistency influence retry and candidate decisions. The original
  full-resolution OCR input may require more memory than the enhanced image.
- `spatialOcr.js` reconstructs reading order from word coordinates only if the
  token multiset matches; `receiptOcrSelection.js` selects whole candidates
  conservatively, preserving known evidence. No arbitrary field merging occurs.
- `numericOcr.js` targets a uniquely located damaged total token; it does not
  perform numeric recognition for every item. The result remains a suggestion.

## Retailer adapters

The registry at `src/domain/receipts/parsers/registry.js` selects NORMA, REWE
or LIDL when recognized, otherwise the shared generic parser is used. An
adapter specifies its retailer identifier, header matcher and optional
secondary evidence, total normalization, supported quantity layouts, footer
boundaries and tax/payment suggestion rules. Shared parsing, classification,
integer-cent calculations and reconciliation remain in `receiptParser.js`.
Add new retailer formats only with fictional regression fixtures for clean and
corrupted OCR and tests for ambiguous or conflicting evidence.

NORMA supports quantity details on a separate line and `Einkaufswert`/`Summe`.
REWE supports weighted products, `SUMME EUR` and payment corroboration. LIDL
supports inline unit price and quantity and excludes tax summary/payment rows.
Tax, payment and numeric total suggestions are not accepted automatically.
The review screen supports manual parser selection without another OCR pass,
with confirmation before replacing manual edits and no re-parsing after a
purchase operation starts.

## Privacy and limitations

No new runtime dependency or database migration is introduced by this issue.
Do not commit real receipt photos, OCR transcripts or purchase identifiers.
OCR is local; model/worker asset downloads may still use the network. The
quality, retry and candidate thresholds are provisional. High-confidence
incomplete OCR may still be retained; a missing or ambiguous value requires
manual review. A complete VAT table cannot be guaranteed from OCR alone.
Neither arithmetic agreement nor a high OCR confidence proves recognition
accuracy. Device-dependent photo resolution, orientation, memory and elapsed
recognition time must be measured on the target mobile browser.

## Validation and release

Run the full test suite, lint, lint contract, module boundary audit, build and
`git diff --check` using the repository's declared Node version. Review the
actual PR diff and required CI for the final head. No SQL changes are expected;
existing RECEIPT-01 database deployment prerequisites still apply.

Mobile validation is explicitly deferred to after the merge for this release.
Record this exception in the PR and do not claim mobile acceptance before it
is executed. Verify the deployed frontend version, camera permission, capture,
retake, OCR asset loading, cancellation, manual parser selection and review of
NORMA, REWE and LIDL receipts. Compare retailer, date, total, suggested total,
products, quantities and false positives against the original photos using the
[benchmark](RECEIPT-02-BENCHMARK.md). Record timing and device/browser details.
Do not confirm previously registered purchases during recognition-only tests.
Use a separate test household for purchase and duplicate-handling checks.
If the release introduces a regression, stop using the affected workflow and
review the frontend rollback; do not replay or delete confirmed purchases.

Record the actual mobile results and follow-up findings on #94. The benchmark
and mocked unit tests are not evidence of production OCR accuracy.
