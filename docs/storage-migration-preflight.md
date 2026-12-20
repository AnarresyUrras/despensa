# BUG-143: household storage migration preflight

This is a read-only diagnostic, not a database migration. It reuses the
normalization planner from ADR-0003 on the actual legacy record identities
rather than the client-normalized state. The SQL export is scoped to one
explicit household UUID and returns only the fields required by the planner
and its reference audit. Run it in the SQL Editor with the project and
household verified. No function, table, row or permission is changed.

## Run locally

1. Open `supabase/operations/storage_migration_preflight_export.sql`.
   Replace the all-zero placeholder with the selected household UUID in
   your SQL Editor. Do not commit the edited SQL or any exported data.
2. Execute the SELECT and download the one-row result as JSON. It must
   have the shape `[{"preflight_input": {...}}]`; a JSON-encoded string
   inside that result cell is also supported. Use a fresh version-3 export:
   earlier versions lack the full catalogue and planning-reference audit
   and are rejected.
3. Save the export outside the repository. With Node 24, run from the
   repository root:

   ```powershell
   node scripts/storage-migration-preflight.mjs "$HOME\Downloads\storage-preflight.json"
   ```

The script performs no network or database operations, does not create
files, and returns aggregate counts and fixed diagnostic labels only.
Share those aggregates, not the exported data. A nonzero exit code of 2
means review is required; 1 means the input could not be read or validated.
Zero means this diagnostic found no mapping/reference conflicts, **not**
that the database is ready to change. Delete the private scratch export
when it is no longer needed, according to your data handling policy.

Use only fictional inputs in automated tests. The SQL query itself
requires the deployed PET-01 and inventory-operation migrations; if any
referenced table does not exist, stop and check the schema rather than
altering the production database.

## Dependency and compatibility gates

Before applying any persistence migration:

- **Database and cloud validation:** extend the row kind contract,
  validate product/category/location references within each household,
  and preserve RLS. Inventory SQL workflows and JSON field validation
  currently expect legacy names and copied metadata.
- **Stock:** preserve the existing row ID; otherwise pet consumption rules
  and their restock episodes can be deleted by cascading foreign keys.
  Their counting unit must be explicitly adapted and validated rather
  than assuming a localized string equals a neutral unit code.
- **Catalogue:** there is no standalone catalogue in the target model.
  The user confirmed the original 22 seed identities and all associated
  catalogue metadata (including prices and mock receipt aliases) are
  mock data approved for retirement. Production inspection reported 44 active catalogue rows,
  all original seeds without EANs, and 22 archived seed records. A fresh
  reference audit must nevertheless precede exclusion. The export scans full
  active row data and inventory operation requests/results for catalogue
  IDs, including nested values and keys, without exporting those payloads.
  `counts.catalogDiscardCandidates` is the number of unreferenced,
  barcode-free original seeds excluded from the proposed products, not a
  deletion count. No separate learned-metadata audit is needed for these
  known mock records. Referenced or barcoded seeds require review; other
  catalogue rows receive a product mapping. Existing purchase history
  may refer to a previously deleted catalogue row; never fabricate a
  historical product to resolve it. Update legacy receipt/RPC references,
  preserve actual purchase history, and prevent older clients or the
  archive from recreating seed rows before any retirement.
- **Recipe references:** both `ingredients` and `recipeIngredients` can
  contain stock IDs. Reusable equivalents contain `catalogProductId`
  and/or `productEan`. Keep record identities and update the
  matcher/validator in coordination; distinguish historically deleted
  references from current inconsistencies. Check ingredient EAN against
  both referenced stock and catalogue records, even without a stock ID.
- **Planning:** audit required `mealId` references of cooking slots and
  meal-plan records. Missing or invalid references on active records
  require review; completed meal-plan records are counted separately
  as historical references and do not alone block the diagnostic.
- **Location and barcode consistency:** a valid explicit location ID
  can survive a stale name that no longer resolves. A conflicting known
  name, an ambiguous name or malformed reference requires review.
  Detect duplicate nonblank EANs across the proposed products, including
  catalogue-only products. Do not silently merge. Existing stock locations
  are actual placements, not implicit permanent product defaults.
- **Kitchen:** remap furniture `locationId` and the save RPC, which
  currently checks for kind `cat`. Keep geometry and custom labels.
- **Shopping:** preserve stock IDs, automatic decision IDs and
  completion semantics. Missing references on open items need review;
  completed historical records are reported separately.
- **History and archive:** do not rewrite historic movement labels,
  prices or idempotency receipts. Audit the legacy `household_data`
  fallback and never let it recreate the old model after cutover.
- **Synchronization:** old clients currently create default legacy
  categories when the category array is empty. Add a schema version
  gate at the server, update cached/offline readers and explicitly
  handle pending outbox operations and replayed old RPC receipts before
  adopting normalized writes. An empty outbox cannot be inferred from
  server operation counts. The additive phase-07A database gate is
  documented in [storage-contract-gate.md](storage-contract-gate.md);
  it does not activate a new storage model or authorize production changes.
- **Rollout:** verify a restorable backup, a disposable database test of
  the migration and relevant RPCs, and an atomic cutover that rejects
  incompatible clients without losing pending work. Recheck the
  snapshot under migration locking; a diagnostic export can become
  stale immediately.

The preflight reports counts for pet rules, restock episodes and
inventory operations to remind the developer of those dependencies.
It does not evaluate actual quantities, archived data contents,
outbox state, freezer compartment allocation integrity, unknown future
schema changes or all SQL procedures.
The audit's conservative quoted-token scan can flag incidental matches;
review retained seeds rather than ignoring them. Repeat the reference
audit against the current server state under the migration lock; this
report cannot establish that the database has not changed.
A clean report is therefore intentionally marked `safeToApply: false`.

## Complete transformation (07B)

The version-3 export remains the minimum-data diagnostic. The separate
[complete transformation planner](storage-migration-transformation.md)
uses a version-4 full row export to verify quantities and build proposed
row changes. Both are read-only and neither authorizes a cutover.
