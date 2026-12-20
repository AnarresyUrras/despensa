# BUG-143: complete storage row transformation (07B)

Status: offline migration planner only. No normalized database writes,
kind allowance changes, runtime readers or cutover are installed by this
phase. The phase-07A storage contract gate remains disabled by default.

## Why a second diagnostic?

The version-3 preflight projects identities and reference fields. It is
intentionally insufficient to reconstruct stock quantities, complete
recipes or layout geometry. The version-4 full export and transformation
plan use exactly the same identity and reference audit, but operate on
complete household-scoped active row payloads.

`planStorageTransformation(input)` produces an in-memory proposal:

- `rows`: the proposed complete household row set (not SQL instructions).
- `changes`: new IDs, existing IDs whose JSON would change, and IDs to
  retire. Existing stock IDs must be updated in place, never deleted
  and reinserted.
- `mappings`: stable old location/catalogue/stock bindings. Retain the
  catalogue mapping durably at cutover so that historic purchase IDs
  can still be interpreted.
- `retiredCatalogRows`: exact snapshots of retained non-mock catalogue
  records, including any actual price observations and learned aliases.
  These need a verified backup and an explicitly retained migration
  archive; this proposal does not persist one.
- `discardedSeedIds`: only the original, audited, unreferenced barcode-free
  mock catalogue records.
- `consumptionRuleUpdates`: existing stock ID and old/new counting unit.
  This is a unit-code substitution, not a reschedule or recreation of a rule.

A planning conflict returns no partial row set or mutation list;
`safeToApply` is always false.

## Exact transformation

| Legacy data | Proposal |
| --- | --- |
| Physical `cat` | `location`, with opaque ID, translated built-in type and optional custom name. No product categories are inferred. |
| Real `catalog` | `product`, with an explicit default location where available. Old catalogue metadata is retained separately as a snapshot. |
| Audited mock seed catalogue | Excluded, without inventing products from mock data. |
| `stock` | Same row ID; reference to the new product and actual location. Remove duplicated name, barcode, counting unit and package metadata. Preserve closed/opened quantities, actual remaining amount, estimate flag, minimum, expiry and notes. |
| `kitchen_layout` | Same row, geometry and labels; replace physical furniture location IDs. |
| `meal` | Preserve recipe, attached paths, freezer placement, portions and compartments. Both ingredient lists receive the known product ID; remove the obsolete `catalogProductId` when mapped. Preserve stock references, ingredient text and EAN evidence. |
| Active `shopping` | Add a product reference only for explicit stock/catalogue associations. Preserve decisions, IDs, quantity, unit, generated status and name. No name-based match or guessing a unit for a free-text need. |
| Completed shopping, movement log, historical purchase, meal/cook plans, freezer layouts | Keep original payloads; do not rewrite historic labels, prices, receipt fingerprints or plan/compartment identity. |
| Pet rule | Preserve stock FK and all schedule data; propose the canonical counting unit change only. Do not recalculate already processed occurrences or reopen restock episodes. |

When explicitly converting expense headers for a test cutover, preserve the
historical scan identifier exactly when present. Its amount remains exact in
EUR cents and no receipt lines are invented. The v2 purchase form and server
warn about a historical scan with the same date, retailer (including known
aliases) and paid total, before updating stock or spending. These fields are
a conservative duplicate signal, not proof: confirm explicitly only for a
separate purchase. Later retries of the same v2 request keep their existing
idempotency behavior. Historical manual expenses without a scan identifier
do not trigger this warning.

No automatic ready-meal/ingredient classification occurs. Existing products
start with unclassified usage and category; this avoids falsely treating
frozen meals as ingredients. The existing cooked-portion model stays
independent of purchased product stock.

Decimal strings from legacy stock fields are converted to numbers only
with explicit validation. Package sizes use the existing normalization
rules (for example 0.4 kg becomes 400 g); `openedRemaining` already uses
the canonical physical unit in the existing availability calculation.
Validate that the exact available quantity, unit, confidence and status
stay unchanged. Missing opened amounts remain unknown, not zero;
an absent minimum uses the existing zero default. Invalid counts,
inconsistent remaining capacity, unexpected stock/location fields, or
unhandled references to retired IDs stop the complete transformation.

The proposal is not the final shopping wire format: legacy quantity
and check/dismissal semantics must be adapted by the purchase workflow,
without guessing whether an unspecified quantity means physical pieces
or packages. The current recipe/stock consumers must also be switched to
resolve product master data before these proposed rows can be stored.

## Optional read-only local check

Only after a relevant household has passed the existing preflight,
use `supabase/operations/storage_migration_full_export.sql` in the SQL
Editor against a verified test database or explicitly selected household.
Set the household UUID, execute the SELECT and save the one-row JSON
result **outside the repository**. Unlike the preflight export this
contains complete private row contents. Do not paste, upload or commit
the export or a serialized full plan.

```powershell
node scripts/storage-migration-transform.mjs "$HOME\Downloads\storage-full-export.json"
```

The CLI reports aggregate counts or fixed diagnostic reasons only.
Exit codes: 0 = proposal built, 2 = review required, 1 = invalid input.
It creates no files and performs no network or database operations.
No production execution is required for the phase's fictional regression
tests. Delete private scratch exports when no longer needed.

The new SELECT is a source contract, not a full database backup;
idempotency operation contents and rule schedule data are not exported.
It audits catalogue references within active rows and operation receipts.
For data migration use a consistent, complete server snapshot, including
the private dependent tables and all row metadata.

## Remaining server cutover requirements

- Implement normalized readers, RPCs, compatible row-kind validators and
  reference checks before changing a persisted row. Update active shopping
  and recipe quantity/matching workflows, including #149.
- Recheck current data and dependency records under the migration gate;
  verify immutable history and receipt replay. Never apply an old export.
- Apply stock updates in place, archive real retired catalogue metadata
  and mappings, preserve operation receipts and their version semantics,
  prevent legacy archive replay and reconcile the canonical pet unit with
  the worker without resetting its cursor.
- Audit freezer compartment integrity separately: this phase preserves
  the raw layout and meal payloads rather than asserting those allocations
  are valid. Independently validate cached data, pending outboxes, RLS,
  concurrent writes and database transactions.
- Verify a restorable backup and execute the coordinated migration and
  rollback tests on a disposable database before any production cutover.
  Do not promote the storage contract or execute normalized writes yet.

For stock entered through the freezer map, the optional `freezerBoxId`
stays on the same stock record in v2. If no legacy location named
`Gefrierschrank` exists, the planner derives that storage location from the
explicit stock placement. An unknown legacy location without explicit freezer
placement is not implicitly reassigned. The map can read the preserved
assignment; creating or changing assignments uses the v1 stock workflow.

## Pre-activation rehearsal and abort

The v2 cooking RPCs complete a scheduled recipe or cook it again, resolve
product metadata without copying it into stock rows, and reconcile stock,
movement history and freezer portions in the same transaction. Installing the
RPCs does not change any household's storage version. The SQL fixtures
`supabase/tests/normalized_cooking.sql` and
`supabase/tests/legacy_receipt_v2_transition.sql` cover atomic rejection,
idempotency and the staging abort, not browser-level sync.

Before any actual cutover, validate purchases, cooking and sync with two
independent sessions in a disposable environment. Pause writes for the chosen
production household only after separate authorization and verify there are
no outstanding writes to replay. Recheck the live snapshot and invariants
while writes remain paused. On any failure, abort before accepting v2
writes, verify v1 data and receipts are unchanged, and release the v1
maintenance pause. The rehearsal is not a downgrade after activation.
