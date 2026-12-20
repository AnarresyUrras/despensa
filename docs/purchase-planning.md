# BUG-143: shared purchase planning contract

This is phase 06's pure domain proposal, not a deployed mutation or database
schema. Both Einkaufsliste confirmation and receipt review can call
`planPurchase(snapshot, request)` after resolving the user's choices. The two
entry methods are alternatives for a single checkout, not a combined workflow.

## Inputs

Use a normalized, **single household** snapshot:

- `products`: master data, with canonical counting unit, package size and
  physical unit (or both unknown), optional category and explicitly configured
  default location.
- `categories`, `locations`, `stock`: current storage and quantities.
  A stock row has its own ID, productId, actual locationId, closed/opened
  quantities and optional expiry.
- `shopping`: active requirements with stable ID, `kind: 'manual' | 'derived'`,
  optional productId, and `amount: { basis, quantity, unit }`. Adapters must
  translate legacy localized and unitless amounts explicitly, not infer
  physical quantities from package counts.
- Optional `recordedOperationIds` and `recordedReceiptFingerprints` are
  **authoritative persisted** identities when supplied. They do not replace
  the server operation ledger and receipt uniqueness check.

A request provides an operation ID, acquisition timestamp, source
(`manual` or `receipt`), and reviewed lines with unique IDs. Each line
identifies a product explicitly, by a unique known barcode, or by an explicit
new product draft with a caller-provided stable ID. A raw OCR description
is not sufficient to create or match a product. Specify the actual acquired
amount, optionally an explicit destination/target stock and expiry, and
reviewed `shoppingItemIds` in intended allocation order. For an unmatched
shopping item, selecting it is the explicit product-equivalence decision
for this acquisition. Do not silently link the recipe's reusable equivalence.

`suggestPurchaseShoppingMatches` returns candidates by confirmed product
identity only; the user reviews which requirements the receipt line serves.
Receipt lines with no shopping item still add stock if confirmed. Explicit
expense-only receipt lines do not add stock. For the manual route at least
one shopping item must be selected. A receipt request also contains the
reviewed fingerprint, total in minor currency units, ISO currency code
and retailer; a manual request must not contain a receipt.

Example acquisition line:

```js
{
  id: 'line-1',
  productId: 'product-rice',
  amount: { basis: 'stock', quantity: 2, unit: 'packages' },
  shoppingItemIds: ['need-rice']
}
```

With a fixed 500 g package size, this buys two packages (1 kg), independent
of a recipe requirement of 2 kg. An explicit physical acquisition of 1 kg
also converts to exactly two packages; 750 g cannot become 1.5 packages.
For compatible stock counts, unknown package size is allowed; physical
fulfillment must be reviewed until the metadata is known. A counting unit
of `pieces` and physical `pieces` remain distinct via `basis`.
Mass and volume use integer milligrams/microlitres internally; finer
precision, overflow and variable package sizes are not silently rounded.

## Result and invariants

- A ready result proposes product creations, grouped closed-stock credits,
  acquisition lines, actual manual requirement residuals, expenses and
  receipt metadata. A zero residual means remove the fulfilled active
  item, not delete acquisition history. Credits with a null stockId request
  a new stock record; the commit layer assigns its stable ID and associates
  purchases and movements. Existing targets are identified by product,
  actual destination and compatible expiry; ambiguous targets require a
  selection. Credits include expected closed/opened counts for revalidation.
- Destination order: explicit choice (including a selected stock row) >
  explicit product default > category
  default > unique existing stock placement > ask. Invalid saved or explicit
  references require review; choosing a destination never edits defaults.
- Budget acquired contents across reviewed manual requirements in order,
  never spend the same content twice. Never decrement derived requirements
  directly: recompute from committed inventory. Unmatched or differently
  resolved products and incompatible units need review. The planner reports
  actual quantitative manual allocations separately from selected items.
- Manual paid amounts are optional; unknown price is null, not zero.
  Receipt import proposes one expense for its reviewed total, regardless of
  the individual line prices. Financial reporting must not additionally
  sum acquisition line prices into expenses.
- Cancelled, already-recorded or review-required results contain no partial
  write proposals. A ready plan is not a committed purchase. It contains
  deterministic line identity (operation + line ID); actual durable IDs,
  movements, replay response and uniqueness are the commit layer's job.

## Integration gates

Phase 07 must establish authoritative household validation, version-gated
persistence, receipt fingerprint uniqueness, operation ledger and atomic
stock/movement/acquisition/expense/list writes. Revalidate the entire
proposal against current state under the appropriate transaction lock;
a caller cannot authorize its own write by presenting a ready plan.
Replay a previously committed operation from its durable ledger, not by
reapplying deltas. The pure duplicate checks are advisory until integrated.

Phase 08 adapts the legacy shopping state and UI, distinguishes ordinary
checklist actions from purchase confirmation, handles unresolved products
and provides localized results. Phase 09 adapts receipt review and
matching, including unknown products, extra items and expense-only lines.
The user must select one purchase method per checkout; cross-method
automatic reconciliation is deliberately excluded. Warn before confirming
receipt import of a previously manually recorded checkout.

This planner models normalized pantry stock, not independent freezer
compartment allocation, variable-weight batches, partial-move rule
redistribution or refunds. Keep existing cooking, freezer and pet-rule
contracts; no production writes or migration are part of this phase.

## Normalized receipt discount review

A scanned receipt may have discount lines whose scope is not clear. The
normalized purchase form requires an explicit assignment for each such line:
a receipt position or a basket coupon. The form keeps the original editable
amounts unchanged and applies each assignment once when preparing the
purchase. A discount applied to a stocked product reduces its stored line
price and marks it as an offer; a basket coupon affects only the purchase
header. A deleted position must be reassigned. A discount larger than its
position, or a mismatch with the reviewed receipt total, blocks submission.

An unrecognized retailer may be left blank or set to the reserved
`Andere` entry. Both record a generic purchase without creating a
retailer. Named retailers still require matching or explicit confirmation.
New retailer and product identities use the storage contract's prefixed
UUIDs and are stable when retrying the same form.

### Database regression

On a disposable database with all migrations and a fictional Auth user,
run `psql -v ON_ERROR_STOP=1 -f supabase/tests/normalized_purchase.sql`.
The fixture creates a dedicated household and rolls back every change. It
checks creation of canonical retailer and product records, the reviewed
line prices and coupon, and an identical retry that leaves one purchase,
one stock increment, and one movement. It does not activate or verify v2
for an existing household.

### Copy planned shortages in normalized storage

The dashboard calculates physical shortages using resolved product
metadata, not raw pantry rows. Selecting shortages adds unlinked shopping
rows in grams, millilitres or pieces through a dedicated durable workflow.
The database compares an existing row against the snapshot used by the
caller before changing its quantity. A stale change rejects the entire
batch, and an identical retry does not append entries. This action records
a shopping request only; it does not change stock, confirm a purchase or
turn physical units into package counts.

On a disposable database, run
`supabase/tests/normalized_recipe_shortages.sql` after applying the
migration. The fixture verifies inserts, updates, replay and the rollback
of a batch containing a stale shopping entry.

### Confirm a normalized recipe shortage purchase

For an open physical recipe shortage, choose an existing pantry placement,
select an existing catalog product with known packaging and choose its first
pantry location, or explicitly create a product with a verified location,
counting unit and package size. Enter the actual number of full packages acquired. The database
then updates stock, the remaining shopping quantity and one movement together.
A new product gets an operation-bound identity; an existing name must be
resolved to existing stock rather than silently creating a duplicate master
record. The recipe recalculates from refreshed stock; do not also register the
same purchase through receipt import. No expense is inferred. Automatic
shopping rows remain outside this v2 path.

On a disposable database, run
`supabase/tests/normalized_recipe_purchase.sql` after applying the
migrations. The fixture buys 800 g of a 2,000 g requirement and then the
remaining 1,200 g against existing stock, verifies stale quantity and package
rejection, and proves that a retry does not add stock or restore the list row.
It also covers a partial purchase with a new product and verifies that retries
and duplicate names do not add another product or movement. Placing an existing
catalog product preserves its canonical identity and default location, and a
later purchase reuses the already created placement.

If a selected existing product has neither package size nor physical unit,
the review accepts explicit compatible package contents. They are saved
only with a successful purchase and only while both previously reviewed
fields are still empty. A concurrent change is not overwritten. The
existing opened quantity and its recorded or unknown remainder are
preserved. The database regression verifies both this initialization and
rejection of a stale attempt to replace it.

### Validate normalized recipe links

A recipe in normalized storage can refer to its product without depending
on a particular stock placement. The legacy structured-recipe validator
continues to apply to v1. The authorized normalized writer or migration can
use canonical product IDs; a deferred check verifies same-household
references after the related rows have been written.

Run `supabase/tests/normalized_recipe_references.sql` on a disposable
database to verify migration ordering, active v2 references, a rejected
missing product, and unchanged legacy validation.
