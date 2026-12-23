# RECEIPT-01 (#72): Camera receipt import

## MVP scope

Open **Kassenbon scannen** from Einkaufsliste or Ausgaben. Capture one
physical receipt. A successful camera capture or gallery import releases
the camera and replaces the live video with the bounded photo preview and
confirmation actions. Explicit retake reopens the camera; canceling a
retake restores the original. Accept the image to start German OCR
automatically. Review the retailer, date, product lines, quantities,
units, destinations and amounts. Correct or add missing lines and remove
incorrect lines before confirming. The reviewed amounts must reconcile
with the receipt total. Confirmation requires an authenticated cloud session.
After confirmed persistence, share the original camera JPEG, download it,
or discard it. Sharing does not register another purchase.

The prototype has no PDF import, multiple-photo capture, image stitching,
manual image processing, retailer-specific parser adapters or fuzzy matching.
Add enhancements only when real receipt testing demonstrates a need.

## Implementation and data handling

- `src/features/receipts/` owns the temporary capture, OCR and review UI.
- `src/services/receipts/` handles camera access and local OCR.
- `src/domain/receipts/` contains parser, matching, review and purchase input
  logic. Amounts are reconciled in integer cents. Exact name matches and
  confirmed retailer-specific aliases reference existing catalog IDs.
- The small Tesseract.js 7.0.0 engine facade loads with the app shell; the
  worker, core and German model are initialized only on receipt recognition.
  Assets are staged locally from the pinned packages (see RECEIPT-03). The
  photograph is processed in the browser, not uploaded to an OCR service.
- `register_receipt_purchase` uses the existing inventory operation ledger,
  household membership checks and household locking. Stock changes, catalog
  observations, aliases, movements and the total expense are written in one
  transaction. Existing shopping reconciliation triggers evaluate stock
  changes. Non-stock lines contribute to the total without adding stock.
- A receipt fingerprint flags possible duplicates; it is not proof of receipt
  identity. A separate legitimate purchase requires explicit confirmation.
  Retries of the same operation must preserve its ID and request.
- The persistent outbox (when enabled) stores the reviewed JSON operation,
  not the photograph. Local acceptance is not server confirmation.
- Original photographs remain local. The temporary receipt draft stores the
  original File, recognized draft, review inputs and diagnostic reports in
  device-only IndexedDB, scoped to the current user and household (or a
  separate fictional demo). The app can restore an interrupted receipt on
  reopening; the draft expires after 24 hours of inactivity and is removed
  on discard or confirmed sign-out. No photo is uploaded or synced as part
  of purchase confirmation. Local storage failure leaves the live draft
  usable but warns that it may not survive a reload. Native sharing sends
  the file to the destination selected by the user.

## Limitations

Camera access requires HTTPS or a supported secure local origin and user
permission. File sharing depends on browser support; download is the fallback.
OCR quality varies with image clarity, lighting, receipt length and layout.
Fictional parser fixtures are not a substitute for real receipt tests. The
parser is a draft generator; users must verify the extracted data. Existing
weighted products require a valid conversion to whole catalog packs; otherwise
review is required. New measured products use the reviewed measured size as
one pack. Offline OCR asset availability and mobile memory use are not yet
verified. Local/demo mode does not support receipt purchase confirmation.

## Validation before release

Run from the repository root with its declared Node.js version:

```sh
npm test
npm run lint
npm run test:lint
node scripts/check-module-boundaries.mjs
npm run build
git diff --check
```

In the dedicated Supabase test project, apply
`supabase/migrations/20261213_register_receipt_purchase.sql` after all prior
migrations, followed by `supabase/migrations/20261213_z_receipt_review_fixes.sql`.
Do not reapply a migration already installed. Execute `supabase/tests/register_receipt_purchase.sql` there only;
it uses disposable data and rolls back. Check the existing database regression
suite and concurrent submissions as applicable. Never run fixture scripts in
production.

Manual acceptance checks on a supported mobile browser over HTTPS:

- Open the scanner from both entry points; deny permission, cancel and retake.
- Scan real receipts from several stores, including an unknown store. Verify
  totals, missing lines, quantities, discounts, deposits and weighted items.
- Confirm a reviewed purchase in the test household. Compare stock, catalog
  history, spending and shopping requirements with the expected changes.
- Repeat the same receipt and verify the duplicate warning. Retry a failed or
  interrupted confirmation without registering the same purchase twice.
- Verify that pending or failed synchronization does not present a false
  success. Check household isolation and the outbox recovery path.
- Share or download the original JPEG after confirmation. Cancel sharing or
  simulate an error and verify that the photograph remains available.
- Inspect network requests: receipt images must not be sent to the OCR asset
  providers or to Supabase. Verify worker and camera cleanup.

Record actual results, unresolved findings and final PR-head CI checks in the
pull request. This document does not assert that these checks have passed.

## Deployment

Production deployment requires explicit authorization and verified database
recovery arrangements. Apply both version-controlled receipt migrations in order before exposing
frontend receipt confirmation. Do not execute test fixture scripts against
production. After the coordinated frontend rollout, verify application loading,
RPC availability and permissions, camera access and OCR asset loading. Perform
any real purchase smoke test only with explicit authorization and review the
resulting inventory and spending records. If a release fails, disable or roll
back the affected frontend and investigate queued or confirmed operations;
never blindly replay, delete or rewrite confirmed purchase data.
