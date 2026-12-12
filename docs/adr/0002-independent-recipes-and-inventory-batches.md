# ADR-0002: Independent Recipes and Inventory Batches

## Status

Proposed — requires review before implementation of persistence changes.

## Date

2026-12-11

## Context

DOMAIN-01 (#70) separates product and recipe identities from their physical stock.
The current `household_items` model stores `stock` and `meal` JSONB records.
Stock records combine metadata, location, closed/opened quantities and expiry.
Meal records combine recipe metadata and attachments with a single preparation
date, location and portion count; zero-portion meals serve as recipe templates.
Ingredient, shopping, cooking and meal-plan references depend on those identities.

The baseline uses `(household_id, id)` as its primary key and a kind allowlist.
DB-03 (#8) provides atomic workflows and idempotent operation receipts. DB-02 (#7)
persists pending intentions in a scoped IndexedDB outbox. BUG-01 (#10) derives
shopping requirements and persists user decisions separately. ARCH-01 (#46)
separates domain rules, feature actions and synchronization infrastructure.
These contracts must survive the change, including local/demo mode.

## Decision Drivers

- Preserve all quantities, references, attachments and historical records.
- Prevent lost updates, duplicate deductions and cross-household access.
- Keep confirmed rows separate from pending operations.
- Support incremental implementation without an incomplete production rollout.
- Prefer reversible, auditable migration over destructive conversion.

## Considered Alternatives

### Option 1: Keep combined stock and meal records

Smallest schema change, but multiple physical batches require duplicated metadata
or nested records with competing updates. Recipe lifetime remains coupled to stock.
Reject.

### Option 2: Introduce dedicated relational domain tables now

Provides native foreign keys and stronger schema constraints, but requires a wider
rewrite of pagination, Realtime, RPC receipts, outbox reconciliation and caching.
Defer a physical storage redesign unless the existing row model cannot enforce
required invariants safely.

### Option 3: Introduce independent kinds within household_items

Reuse row-oriented synchronization, existing household identity and operation
infrastructure. Requires explicit server-side validation of cross-record invariants,
updated kind allowlists and transactional operations. Select this option subject to
review and proof that all write paths enforce the invariants.

## Decision

### Logical domain model

| Entity | Proposed kind | Authoritative fields |
| --- | --- | --- |
| Product | `product` | Stable ID, name, EAN, canonical unit, minimum stock, product metadata |
| Stock batch | `stock_batch` | Stable ID, productId, closed/opened quantities, expiry, location, batch-specific notes and lineage |
| Recipe | `recipe` | Stable ID, name, category, ingredients, instructions, links, photoPath, pdfPath |
| Cooked batch | `cooked_batch` | Stable ID, recipeId, M/S portions, preparation/freezing dates, location, box and lineage |

Names and kind strings are proposed contracts, not existing schema. Keep physical
quantities only on batches. Preserve the existing meaning of opened/closed counts
and use explicit non-negative M/S counts (legacy M = portions - small). Do not
invent quantities or infer a freezing date from a preparation date. Unknown dates
and locations remain unknown; UI display defaults must not become stored facts.
Use canonical date-only values for known calendar dates; use null for unknown.
Maintain compatible units using existing conversion rules; never sum incompatible
units. Reject invalid quantities, units and dates rather than silently clamping.
Keep catalog and price history independent; reconcile catalog/product references
explicitly without silently merging similarly named records.

Use stable household-scoped string IDs. Preserve valid legacy IDs as product/recipe
IDs where possible; allocate deterministic, namespaced batch IDs with explicit
collision checks against every kind. New IDs are generated once per intent and
persisted before dispatch. References must resolve within the same household to
the correct kind. Enforce these invariants transactionally on every write path;
if that cannot be guaranteed with JSONB, revisit the physical schema decision.

### Selection, reservations and inventory operations

- FEFO for eligible stock batches: earliest known expiry first, unknown dates last,
  stable ID as final tie-breaker. Expired stock is excluded from automatic use;
  explicit handling must be a deliberate, validated user action. Compare calendar
  dates consistently in the application household-date convention.
- FIFO for cooked batches: earliest known preparation date first, unknown dates
  last, stable ID as final tie-breaker. Respect portion size, eligibility and
  reservations. Manual batch selection must enforce the same quantity and access
  constraints. Do not silently substitute M for S or vice versa.
- Plans reference recipe identity and retain explicit batch allocations for
  reservations. Reserve, release, reallocate and complete transactionally; never
  consume reserved quantities twice. Existing completed plans remain historical.
- Recooking creates a new cooked batch rather than overwriting the old batch.
  Removing or consuming the last portion must not remove the recipe or files.
- Splitting creates a stable child batch with source lineage and inherited dates;
  moving changes location without changing quantities. Partial moves are splits.
  Validate conservation per product/unit and per recipe/portion size.
- Cooking, purchase, consumption, plan completion, movement history and shopping
  decision invalidation must commit or roll back together as applicable.
- Keep immutable historical references and display snapshots. Add product/recipe
  and batch references to new movements; never rewrite past quantities or times.

### Synchronization and concurrency

Retain operation UUIDs and the existing server idempotency ledger. Validate exact
payload/version on retries; return existing receipts for already committed requests.
Lock the relevant household/entity and affected batch rows using a documented,
consistent lock order shared by all mutation paths. Resolve selection and
reservation against current server state inside the transaction, not stale client
snapshots. Prevent concurrent inserts or reservations from bypassing the locking
strategy. Validate expected state for explicit edits; report conflicts without
silently overwriting remote changes. Reconcile from authoritative current rows.

Extend the row kind and operation action contracts, payload validation, receipts,
confirmed-row readers, pending projection, pagination, Realtime and local cache
handling together. Preserve outbox ordering, scoped isolation and attachment
recovery. Reuse existing coordinators rather than adding a second write path.
Version new payloads and local snapshots independently of the current outbox
schema version. Do not mutate the immutable payload of an admitted operation.

### Migration and compatibility

1. Inventory all legacy data shapes and references using fictional fixtures. Treat
   `household_items` as the current row source and `household_data` as legacy;
   follow existing initialization rules to avoid importing the same data twice.
2. Add version-controlled schema changes and a household domain-version marker.
   Implement idempotent preflight, mapping and verification routines. Record a
   mapping scoped by household and legacy kind/ID to new entity and batch IDs.
3. Normalize numeric IDs to strings consistently with
   `20261210_normalize_legacy_meal_ids.sql`; detect collisions or contradictory
   source records and abort rather than merging or dropping them.
4. Convert each legacy stock row to a product and, when non-empty, its physical
   stock batch. Convert each legacy meal row to a recipe and, when non-empty,
   its cooked batch. Zero-stock products and zero-portion recipes remain. Do not
   merge distinct legacy products or recipes merely because names/EANs match.
   Preserve original metadata, known/unknown dates and attachment object paths.
   Map ambiguous metadata explicitly or report it for resolution before cutover.
5. Migrate ingredient `stockId`, plan/cook `mealId`, active reservations and
   shopping decisions (`auto:`, `check:auto:`, dismissals and related references)
   deterministically. Keep historical purchase/log data and completed plan
   snapshots intact. Recalculate derived shopping requirements using product-level
   compatible batch totals while preserving valid user decisions. Do not silently
   discard unresolved references or allocate unavailable portions.
6. Verify counts, per-product quantities, per-recipe M/S totals, reference closure,
   file paths, decisions and mappings before activating the new version. Run the
   migration twice to prove idempotency. Apply atomically per household with a
   migration ledger and a resumable state; a failed conversion leaves that
   household on the old version.
7. Introduce a server-enforced compatibility fence for old writes, including direct
   DML and every legacy RPC. Old clients may not mutate migrated households; reject
   unsafe writes with an actionable upgrade/conflict response. Do not rely solely
   on frontend version checks or assume all offline devices can be drained.
   Coordinate service worker, client upgrade and cache refresh with the fence.
8. Reconcile existing pending outbox operations before cutover where possible.
   After cutover, check legacy operation IDs against durable receipts before any
   replay. Never replay a committed operation as a new one. Unconfirmed legacy
   intentions that cannot be safely interpreted remain visible as recoverable
   conflicts, with payload and attachments retained. A translated intent needs
   explicit reconciliation, a new linked operation ID and duplicate protection.
9. Version local/demo migration too; persist converted snapshots atomically,
   preserve the previous snapshot until verified and keep user/household scopes.

### Staged outbox reconciliation

`VITE_DOMAIN_RECONCILIATION_ENABLED=true` enables the read-only version/receipt check
under the authenticated worker lock after the domain-state RPCs are installed.
It is disabled by default during implementation. A committed legacy operation is
parked as `domain_confirmed`; an unconfirmed or unsupported legacy intention is
parked as `domain_review`. Both states retain the immutable payload and binary
attachments, preserve FIFO ordering, and prevent legacy replay or automatic discard.
A confirmation from the migration ledger is not a new business receipt. Do not
complete parked confirmations until version-aware authoritative reconciliation is
implemented and validated. Do not migrate production households at this stage.

### Staged version-aware cloud reads

With the same opt-in flag, startup obtains the authoritative domain version and
validates it around the complete paginated scan. Only v1 may use historical
initialization or seed missing categories; the database fence remains authoritative
for concurrent cutover. Realtime events invalidate the scan instead of applying
individual row changes that could mix the two models. A v2 snapshot is held in
memory for the active load, cleared on invalidation or disconnect, and never
published into the legacy view, written into the legacy cache or used to enable
legacy mutations. The initial v2 view is a read-only preview of the authoritative
snapshot, with independent batches, reservation totals and derived shopping
requirements. It replaces the legacy controls for a known v2 household and
hides invalidated data until a new snapshot arrives. The opt-in versioned path
does not publish the legacy offline cache before checking the server version.
V2 editing, attachment viewing, offline snapshots and outbox execution remain
unavailable until their version-aware integration is complete. Keep the flag off
in production.

### Security and attachment ownership

Keep RLS and authenticated household membership checks on all paths. Ensure every
referenced product, recipe, batch, reservation and operation belongs to the same
household; validate reference kinds and ownership server-side. Restrict new RPC
permissions and search paths consistently with the hardened migrations. Existing
Storage object paths and access policies remain unchanged unless a reviewed
migration requires changes. Do not delete files while any recipe or pending
operation still references them. Test both authorized and unauthorized sessions.

### Rollback and recovery

Use a verified backup and immutable mapping/migration ledger in an isolated
environment first. Before cutover, a failed transaction rolls back without changing
authoritative legacy records. Retain protected legacy snapshots during the
transition; never read them as a second live inventory source. After new writes,
restoring old rows alone would lose changes and could replay operations. Freeze
writes, reconcile receipts and post-cutover movements, and use a tested forward
repair or lossless reverse conversion. Reverse conversion is permitted only if it
can represent all new batches, dates, locations, references and decisions without
loss. Otherwise remain on the new schema and repair forward. Define retention and
cleanup only after successful recovery testing. No production migration or data
change is authorized by this ADR.

## Consequences

### Positive

- Recipes and product definitions survive zero inventory.
- Batches retain independent expiry, preparation dates, locations and traceability.
- Existing synchronization and security infrastructure can be extended in place.

### Negative

- More records and stricter transaction, compatibility and migration contracts.
- Old clients and ambiguous pending operations require explicit recovery paths.
- JSONB reference integrity must be enforced and tested across every mutation path.
- Requires real isolated database and multi-session end-to-end validation.

## Implementation

All phases belong to issue #70, a single development branch and a single PR. Keep
that PR as draft until the full agreed scope is implemented and validated.

1. Review this ADR and existing write/reader contracts; capture a clean baseline.
2. Add permanent characterization and failing regression tests for existing
   behavior and new batch invariants. Record RED before implementing each fix.
3. Implement pure domain model, selection, split/move, mapping and conservation
   rules; verify edge cases and local/demo workflows.
4. Add version-controlled migrations, transactional RPCs, authorization and
   idempotency tests; implement migration preflight and recovery fixtures.
5. Integrate outbox, projection, persistence, cache, pagination, Realtime and
   attachment compatibility. Test restart, retries, stale clients and conflicts.
6. Adapt inventory, recipes, freezer, ingredient resolution, cooking, planning,
   shopping, purchases, activity and dashboard without duplicate state.
7. Verify all acceptance criteria, deployment order, real database concurrency,
   household isolation and two-session end-to-end workflows before merge.

Likely affected modules include `src/domain/householdData.js`,
`src/domain/householdSelectors.js`, feature-specific rules/actions and views,
`src/services/inventoryOperations.js`, `src/services/inventoryWorkflows.js`,
`src/services/mealPlanOperations.js`, `src/services/cloudPagination.js`,
`src/services/outbox/`, `src/features/sync/`, local cache and migrations.
Confirm the exact changed files in each phase before implementation.

## Validation

- Unit: FEFO/FIFO ties, unknown dates, expired stock, units, zero/invalid inputs,
  duplicate IDs, numeric legacy IDs, independent metadata, split/move conservation.
- Migration: fictional legacy and current fixtures, unresolved mappings, zero
  quantities, attachments, historical references, reservations, repeated runs,
  rollback, protected snapshots and incompatible old clients.
- Database: unauthorized access, simultaneous depletion and reservations, atomic
  cooking/purchases/planning, lock contention, duplicate/mismatched operation IDs,
  rollback on movement failure, stock conservation and RLS/Storage isolation.
- Integration: local/demo, purchase, cook, reserve, consume and recook across
  multiple batches, shopping decisions, offline recovery and two household sessions.
- Mandatory checks: `npm test`, `npm run lint`, `npm run test:lint`,
  `node scripts/check-module-boundaries.mjs`, `npm run build`, `git diff --check`.
- Dedicated real database and browser E2E tests must use an isolated environment
  with fictional data; mocked integration tests alone do not satisfy the issue.

No tests have been executed for this proposed ADR. No implementation or production
rollout is included in this document.

## Related Issues

- #70 DOMAIN-01
- #7 DB-02
- #8 DB-03
- #10 BUG-01
- #46 ARCH-01

## References

- `docs/ARCHITECTURE.md`, section 7 (Target Domain Model)
- `docs/adr/0001-persistent-synchronization-outbox.md`
- `supabase/migrations/20261208_baseline.sql`
- `supabase/migrations/20261210_normalize_legacy_meal_ids.sql`
- `supabase/migrations/20261211_zz_apply_household_mutation.sql`
- `src/services/outbox/operationContract.js`
