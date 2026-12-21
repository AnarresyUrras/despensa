# BUG-143: normalized runtime storage boundary (07C)

## Status

The new runtime row contract, serializer and ID-based read projections are
implemented. The existing application continues to use version 1 for live
households until all authoritative writers and the migration transaction
are available. A version-2 read does **not** make version-2 cloud writes
safe or enable the new model in the UI.

## Row and snapshot contract

`src/domain/normalizedHousehold.js` defines the independent normalized kinds:

- `location`: physical location (opaque `loc-<uuid>`, type, optional
  typed parameters, custom label).
- `category`: product classification (`cat-<uuid>`, name,
  nullable defaultLocationId). Never accept the legacy kind `cat`.
- `product`: shared identity and metadata (`product-<uuid>`,
  name, barcode, category, explicit default location, package metadata,
  stock counting unit, optional usage).
- `stock`: existing stock ID, productId, actual locationId and quantity
  and stock-specific data. No product names, barcodes, unit labels or
  package metadata may be persisted here.
- The other existing kinds continue with their current identities.
  Historic records are preserved; shopping quantity/decision and cooking
  wire contracts still need coordinated adaptation.

`fromNormalizedRows(rows, householdId)` requires a complete explicitly
scoped row set, rejects unknown/mixed kinds, duplicate IDs, inconsistent
or dangling active references, invalid package/count data and duplicate
nonblank barcodes. It does not create IDs/default records or repair bad
data. The in-memory normalized snapshot has `storageVersion: 2` and an
explicit household ID. It cannot be serialized into another household.
The phase-07B transformation passes its exact output through this reader
before returning a proposed row set.

`toNormalizedRows(snapshot, householdId, client)` emits only canonical
rows. `applyNormalizedChanges(snapshot, householdId, changes)` applies
an in-memory change set to a copy and validates the whole final state,
not just individual fields. These are building blocks for an authoritative
writer; they do not implement database locking, membership checks,
operation idempotency, RLS or permission to delete. Row IDs and kinds
cannot silently change.

## Read projections

`selectResolvedStock` derives product name, barcode, display counting
unit, physical package metadata and location label from the referenced
entities. The temporary German stock-unit dictionary and the existing
location translator are presentation boundaries, not persisted values.
The old recipe quantity calculations still receive canonical physical
units in their existing compatible presentation (e.g. `Stk`). The
normalized writer rejects a resolved display projection, preventing a
caller from accidentally persisting duplicated master data.

`selectNormalizedLocationOptions` returns ID and visible name;
`selectNormalizedStockGroups` groups by location ID, even when two labels
are identical. Renaming a product or location changes only that entity;
moving stock changes only its actual location reference, never its default.
No visual kitchen changes are included.

For normalized recipe references, an explicitly selected product ID is
authoritative across stock placements. Product selection/reference helpers
support v2, and availability/whole-package consumption/matching no longer
substitute a different same-name item for that explicit reference.
A retained recipe product ID can survive removal of an old stock placement.
Legacy matching behavior is preserved. The current whole-package cooking
proposal still requires an unambiguous single eligible stock row per
ingredient; it does not allocate across several placements.

## Cloud compatibility

The default paginated reader still accepts only v1; the normalized
reader can be explicitly selected with `storageVersion: 2` and validates
the complete result. Pagination alone does not establish a consistent
snapshot across concurrent writes; use the existing subscription/revision
barrier plus server version validation before any live v2 load.

Legacy normalization, row serialization, confirmed snapshot storage and
realtime updates reject recognized v2 master rows or normalized stock
shapes rather than treating them as empty or partial legacy data.
An incompatible realtime row invalidates the current legacy write scope
and prevents further cache updates through that scope.

After the additive phase-07A RPC and database trigger tests have passed
on a disposable database, the transitional client startup check can be
enabled with `VITE_STORAGE_CONTRACT_GATE_ENABLED=true`. Leave it false
until the RPC is deployed. With it enabled:

- Check before reading/projecting caches, creating default locations,
  migrating legacy household_data, or admitting the online write scope.
- Recheck after pagination and before establishing readiness; paused,
  unavailable, or unsupported contracts fail closed. Existing disk caches
  and durable queued operations are not erased.
- Browser offline events and realtime connection loss invalidate the
  writable scope. Returning online/reconnecting requires a new complete
  load and version check (if an operation is busy, request a manual
  reload rather than discarding it).
- New offline operation admission is intentionally blocked in this
  transitional mode: a live contract cannot be verified offline. Pending
  operations remain durable. A versioned offline cache and compatible
  outbox replay protocol are required before enabling normalized offline
  writes. This flag is not an end-user setting.

A browser-side check always has a race with a server-side maintenance
state change, so the existing database gate remains authoritative.
There is not yet a contract-row realtime subscription; during cutover
old-row deletion events may precede the first v2 row event. Coordinate
maintenance with connected clients and revalidate the complete snapshot
rather than trusting a mixed stream of row-by-row migration events.
The legacy UI is not turned into a v2 viewer by this phase.

## Mixed households on one deployment

Set `VITE_MIXED_STORAGE_ENABLED=true` together with `VITE_OUTBOX_ENABLED=true`
to opt in to selecting the storage format per household. Mixed mode takes
precedence over the v2-only test flag and automatically requires the live
storage-contract gate. The default build behavior does not change.

The client pins the verified version during each load. Only a verified v1
household reads legacy caches or initializes legacy rows. A v2 household
requires its complete normalized snapshot and never falls back to those
caches. Unsupported, paused or unknown contracts remain read-only.

Mixed mode rechecks the contract with the fixed-token outbox client before
dispatch. If a durable operation was created for the other format, the
worker preserves it unchanged and does not skip it or submit it. Keep the
pre-cutover checks on all browsers/devices: clear pending operations by
synchronizing them in v1, never by deleting local data. The server-side
maintenance gate remains the authority for in-flight writes.

This is a client deployment option, not a migration or activation step.

## Remaining work

- The transitional ID-based location forms are implemented in phase 07D
  (see [location selection boundary](location-id-selection.md)). Connect
  these forms and the remaining inventory, shopping, receipt, cooking,
  furniture and pet-rule workflows to the normalized authoritative writer.
- Implement the atomic acquisition writer, database kind/reference
  validators, migration/retirement archive, version-aware ledger replay
  and the controlled version-2 activation transaction. No generic
  maintenance bypass or direct client write authorization.
- Verify the gate and migration against a disposable PostgreSQL database,
  including concurrency, rollback, scoped grants, outbox version changes
  and E2E tests, before production changes.

## Closed package adjustments

For active normalized households, the durable writer sends adjustments of
existing closed pantry packages to `adjust_normalized_closed_stock`.
The database validates the delta and current stock, updates only the closed
count, and writes one movement in the same transaction. An identical
operation retry returns the saved result without applying the delta again.
The outbox checks that the receipt identifies the exact stock and movement
before refreshing authoritative rows. Opened packs, meal portions, generic
writes, and direct shopping reconciliation are not enabled by this step.

On a disposable PostgreSQL test database, run
`supabase/tests/normalized_closed_stock_adjustment.sql` after applying the
migration. It creates a fictional household, verifies the stock and movement
after retry, checks rejection of an insufficient balance, and rolls back.

## Weekly cooking queue

Active v2 households can add, replace, and remove recipes in the two
weekly cooking slots through `set_normalized_cooking_slot`. This is the
queue for recipes to cook, not the calendar for reserving frozen portions.
The outbox sends the slot the user saw. The server rejects stale edits,
uses the current recipe name, and issues a new slot instance even when the
same recipe is chosen again. Removing a slot does not alter stock, recipes,
or freezer portions. Replaying a completed edit does not re-create a slot.
Completion uses the existing normalized cooking RPC.

Run `supabase/tests/normalized_cooking_plan.sql` on a disposable migrated
database with two fictional Auth users. It verifies household isolation,
stale edits, operation replay and completion of a recipe created by the
new planner. This change does not enable v2 for any household.

## Linking a missing ingredient to stock

The existing Vorrat/TK picker passes the referenced recipe, ingredient
index, observed ingredient list and selected stock placement to
`assign_normalized_recipe_stock`. The server compares the snapshot before
writing and derives the current product ID and barcode from that household's
stock. Only the chosen recipe ingredient changes; the stock, freezer
placement, quantity, preparation and other ingredients stay the same.
A stale tab or retried operation cannot replace a newer assignment.

Run `supabase/tests/normalized_recipe_stock_assignment.sql` on a disposable
database with two fictional Auth users. It verifies both storage locations,
scoped access, stale edits, and cooking from the selected frozen stock.

## Freezer placement from Vorrat

The v2 stock card can move an existing product placement to a selected TK
compartment. The server verifies that the box is in the chosen household
freezer and that no other session moved the stock after the map opened.
It preserves the stock ID, quantities, opened remainder, product default
location and recipe links. The canonical freezer location is created only
when absent. An existing freezer placement for the same product is a
conflict, not an automatic merge. This is placement of stock, not creation
or transfer of cooked portions. A retry cannot undo a later box change.

Verification: `supabase/tests/normalized_stock_freezer_placement.sql`.
This RPC does not create new products, handle quantity splits, or activate v2.

## Manual creation of new stock

The Vorrat form can create a **new product** and its first stock record through
`create_normalized_manual_stock`. Choose an existing storage location or a box
in the TK map. Product metadata and package quantities are persisted separately,
and the starting inventory movement is recorded without creating a purchase.
The server rejects an existing product name or barcode rather than merging
different products. Identical outbox retries return the saved receipt without
duplicating inventory. The receipt is scoped to the exact new rows.

Manual edits, changes to opened packs after creation, adding a new placement
for an existing product, rules on creation, and returning stock from TK to
Vorrat are outside this change. v1 is unchanged; nothing activates v2.
Verify on a disposable DB with `supabase/tests/normalized_manual_stock.sql`.

## Editing existing stock and consuming an opened package

The v2 Vorrat editor can rename the shared product and update this placement's
closed/opened counts, estimated remainder, minimum stock, expiry and notes.
Saving compares the product and stock details observed when the form opened;
changes from another device are rejected instead of overwritten. A rename
does not change product or stock IDs, packaging, placement or recipe links.

Using the open-package minus button consumes one opened package and clears the
aggregate remainder estimate, because the remaining amount cannot be assigned
to an individual package. An identical retry is idempotent and only count
changes create an inventory movement, never a purchase. This does not move
items between locations, change shared packaging, edit consumption rules or
activate v2. Test: `supabase/tests/normalized_stock_edit.sql`.

## Creating and deleting pantry locations

V2 uses `manage_normalized_pantry_location` for the existing Lagerort add
and delete controls. It creates a custom location with an ID tied to the
durable operation. Deletion requires the name that was visible when the
user chose the location. A location is not empty if a stock row still
points to it, even with zero packages; product and category defaults and
kitchen furniture associations also prevent deletion. The reserved freezer
marker is never removed or recreated through these controls. The database
rechecks these conditions atomically under the same household lock as the
stock writers. No stock, history, mappings, or defaults are moved or erased.

The migration depends on `20270104_pantry_location_rename.sql`. Verify
`supabase/tests/normalized_pantry_location_lifecycle.sql` on an isolated
database before rollout. It exercises membership, version and reference
checks, confirmation by a second member, and durable replay after deletion.
The legacy UI and writers are unchanged; this does not activate or retire
any storage contract.

## Removing a stock placement

V2 uses `delete_normalized_stock` when a user removes a stock card. The
request includes the observed placement, product, quantities and package
details; changing that state before confirmation prevents a stale deletion.
The operation never deletes the shared product, location, recipe references
or previous history. It records one outgoing movement for remaining packages
and no movement for an empty placement. A retry returns the saved receipt.

An open shopping entry linked to that stock, or any consumption rule
(including a disabled one), blocks deletion. This prevents dangling live
purchase references and cascading loss of rule and restock history. Completed
shopping entries and recipe links to the product remain untouched. Re-run
`supabase/tests/normalized_stock_deletion.sql` on an isolated database
after the pantry renaming migration and this migration. No data changes at
installation and no changes to legacy writers.


### Adding a placement for an existing product

For v2 households, the pantry can create a second placement for an existing
product by selecting its catalog identity and an unoccupied pantry location.
The existing product metadata and any other placements are unchanged. The
workflow rejects duplicate placements, stale packaging details, and freezer
destinations while holding the household writer lock. It records exactly one
incoming inventory movement; retries return the original result. It does not
record a purchase or change the v1 add-stock flow.

### Pantry barcode registration

Scan or type a code and confirm the unopened pack count and pantry destination.
In v2, barcode matches come from product master records even if a product has
no current stock. A scan creates the product and placement only if the product
is new; otherwise it creates a missing placement or increases the selected
placement. A concurrent change to that placement is rejected by the stock edit
observation check. The scanner reuses the established inventory RPCs and does
not need a new migration. Unrecognized codes still open manual entry with the
code filled in; v1 and catalog scanning keep their existing paths.

### Adding a manual shopping item

The v2 shopping form writes a standalone, open item of quantity one through
the durable outbox. The operation has no links to stock, purchases, recipes
or automatic decisions and does not change pre-existing shopping rows, even
with the same name. Retrying the same operation returns the original item;
adding the same name as a separate user action still creates a separate item,
as in v1. This change only restores adding items. Checking, editing quantities
and clearing completed items are separate workflows.

### Checking a manual shopping item

The v2 checkbox toggles only the completion flag of a standalone manual
shopping row. It compares the full confirmed row before writing, so a change
on another device or a removed item is not overwritten. Replaying a previous
check does not reverse a later uncheck. The checkbox does not register a
purchase or touch inventory. Recipe shortages that use the purchase review,
stock/product links, automatic decisions, restock entries and purchased
history are excluded until their own workflows are restored.

## Automatic dated-plan completion and history

Once the v2 calendar is live, apply the reviewed history and automatic
completion migrations before enabling the updated client. Installation
changes no household data. The database fixes the first eligible plan
date to the Berlin calendar day on which the completion migration is
installed. Plans already overdue on that day do not reduce stock, even
if an older client submits them later. They can still be removed
individually under pending past plans to release their reservations.

The scheduler checks confirmed cloud data on open, resume and periodic
refresh. It completes at most one plan per pass and keeps the existing
partial-stock and movement rules. Completion checks the observed plan
and holds the household lock; a replay or a second actor cannot take
the same portions twice. After 60 days, eligible completed calendar
rows are pruned as before; movements, operation receipts and pending
plans are not pruned. Weekly slots and v1 are unchanged.

Run `supabase/tests/normalized_due_meal_plan.sql` and
`supabase/tests/normalized_meal_plan_history.sql` on an isolated database.

## Inventory consumption rules

The stock card uses the canonical product unit to compare an existing
consumption rule, while displaying the inventory's readable unit label.
For example, the `packages` rule matches a placement displayed as
`Packungen`. A genuinely different unit still requires new quantities.
The v2 stock editor saves the rule independently of the product form;
it requires a confirmed rule read, online access, and the original
revision. It never silently overwrites another session's edits.

Install `20270120_normalized_consumption_rule_checked_unit.sql` before
deploying the editor. It updates the checked save function to read the
canonical v2 product unit under the existing household lock. Installation
does not update any saved rule or change the scheduled worker. Verify
`supabase/tests/normalized_consumption_rule_checked_unit.sql` with
fictional data, including stale revisions, authorization, and stock retention.
