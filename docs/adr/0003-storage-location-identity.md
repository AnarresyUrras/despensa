# ADR-0003: Separate storage, product identity and price tracking

## Status

Accepted design; implementation in progress (#143). This ADR records the
target contract, not a completed database migration.

## Date

2026-12-16

## Context

The legacy household model calls physical storage locations `categories`.
Stock and catalogue records refer to them by visible German names.
Kitchen furniture links to legacy category IDs. Stock records duplicate
product identity and package metadata from the optional price catalogue.
Location defaults, custom names, receipt purchases, recipe links, movements
and pending offline mutations must survive the transition.

## Decision

Use independent household-scoped entities with the following responsibilities:

- `locations`: physical storage. Opaque `loc-<uuid>` ID, a language-neutral
  type, applicable typed parameters such as a cabinet number and an optional
  custom name. The actual location is not the product's category.
- `categories`: product classification, opaque `cat-<uuid>` ID and a
  default location reference if configured. Changing that rule does not
  automatically move existing inventory. Category creation and assignment
  are not part of this preflight; existing products start unclassified.
- `products`: the independent registry (`product-<uuid>`). Name, barcode,
  category, default physical location, fixed package size and measurement
  unit, and stock counting unit belong here. Product identity does not
  depend on the presence of a price record or on current inventory.
- `stock`: existing stock ID, product reference, actual physical location,
  quantities of closed/opened packages, opened remaining quantity and
  estimation flag, minimum quantity, expiry and notes. Multiple stock
  records can reference the same product. Do not copy shared product fields
  into the final normalized record.
- No standalone `catalog` entity in the target model. Actual confirmed
  purchases retain their known prices; rolling purchase counts are derived
  from purchase history if needed. Optional price observations and target
  prices are separate future concerns. The legacy catalogue remains available
  to existing clients and RPCs until a coordinated cutover.

Fixed package variants have distinct identities when their metadata differs.
Unknown package sizes remain unknown; no quantity is invented. Support for
variable-size purchases requires separate actual quantity metadata and is
not implemented by this preflight. Existing raw metadata is not removed.

Resolve built-in location names through translation keys and parameters.
User-defined labels remain verbatim. The current German fallback belongs
in a dedicated dictionary; a future i18n provider can replace the translator
without rewriting stored records. Full language selection is outside #143.
Neutral unit codes are used in proposed product records; the current UI
and persisted legacy unit strings remain unchanged.

Keep the kitchen drawing, geometry and furniture association semantics
unchanged. Internal cabinet compartments are out of scope.

### Migration identity and review

- Replace legacy physical location IDs with opaque deterministic IDs and
  return explicit old-to-new mappings. Preserve legacy stock IDs and map
  retained catalogue IDs to products before retiring the legacy registry;
  a catalogue's old ID is not a new product ID.
- Migration IDs use the first 16 bytes of SHA-256 over UTF-8 compact JSON
  encoding of `["despensa-migration-v1", entity, sourceKind, legacyId]`,
  with RFC UUID variant bits and version 8 bits. The entity is "location"
  or "product"; the source is "cat", "catalog" or "stock". IDs are scoped
  by household. The server must reproduce the encoding and check collisions
  against every persisted row kind in the household before writing.
- The planner resolves explicit location IDs or unambiguous exact names /
  historical aliases. A valid explicit ID may survive an obsolete name
  that no longer resolves after a rename, but an invalid or ambiguous
  label or a label resolving to a different known location requires
  review. Existing layout furniture bindings are explicitly mapped.
- Retained legacy catalogue records each receive a product identity.
  Exclude only the approved original seed identities (seed-1 through seed-22)
  with no barcode and no detected references in the complete audit.
  A referenced or barcoded seed requires review; an absent audit cannot
  authorize exclusion. The user confirmed historical seed metadata,
  including receipt aliases, is mock data and need not be preserved.
  Stock can share a retained identity through a compatible explicit
  link or an unambiguous barcode
  and compatible known package metadata. Stock-only rows can share a
  product if all rows for the barcode agree on name, package and counting
  unit and have no explicit catalogue link; the smallest legacy stock ID
  anchors the group. Never merge by name alone. Conflicting links and
  ambiguous barcodes are kept separate in the plan for review. All
  duplicate nonblank barcodes across distinct proposed products require
  review, even without stock. A stock-only product starts without an
  explicit default location; a unique current stock location is only
  a suggestion for future purchases, not a permanent override.
- The planner returns products and bindings, not rewritten persisted rows.
  It does not update quantities, prices, historical labels, recipe
  references or shopping and offline operations. These references must be
  explicitly classified as stock IDs, catalogue IDs or product IDs before
  switching the persistence format. A plan with no unresolved issues is
  not proof that all dependent references or server constraints are safe.

## Alternatives considered

- Keep names as foreign keys: rejected because renaming and localization
  would change identity and potentially move or duplicate stock.
- Keep historical location IDs: rejected to separate location and category
  identities from the localized legacy identifier. Explicit mappings are
  required to preserve associations.
- Embed product metadata in both stock and catalogue: rejected because
  edits could diverge and products without price tracking would have no
  independent identity.
- Adopt the new persistence format immediately: rejected because older
  clients, SQL allowlists and offline snapshots depend on legacy kinds and
  fields.

## Implementation and rollout

1. Characterize existing behavior and record identity constraints.
2. Introduce independent typed models, label resolution and read-only
   preflight planners. Existing initialization uses the same default
   definitions while retaining its legacy row shape.
3. Design and test the coordinated server migration, including an explicit
   policy for old clients and pending outbox operations, legacy archives,
   unresolved references, linked recipes and purchase operations. Do not
   remove legacy fields or change a row kind before compatible readers
   and writers are ready. Remove the approved seed rows only at that cutover,
   with the reference audit repeated under the migration lock.
4. Switch forms, selectors and workflows to ID-based choices. Preserve
   historical movement labels and all non-location product data.
5. Introduce product categories and purchase reconciliation.

A preflight result must be validated against actual household records
and server constraints using a complete and consistent snapshot. The
legacy names of built-in IDs are recognized only if exactly equal to
their historical default; legacy data cannot distinguish a deliberately
chosen name identical to that default.

## Related issues

- #143 purchase and inventory reconciliation
- #128 structured recipe ingredient matching

The read-only household diagnostic is documented in [storage migration preflight](../storage-migration-preflight.md).
