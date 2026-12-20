# BUG-143: reviewed manual acquisition (08A)

The reported recipe shortage path persists a manual physical shopping
request without a stock ID. The old purchase button only supported linked
stock requirements. This phase implements an explicit manual checkout
for persisted unlinked entries (including entries that were checked off
without purchasing).

1. Open a review, choose an existing stock placement or a new product,
   and enter the actual number of purchased stock units. A new product
   needs an explicitly selected location and, for physical requirements,
   compatible fixed package size and physical unit.
2. Preview the remaining request using the shared purchase quantity rules.
   The checkbox still only marks an entry; cancellation writes nothing.
3. Commit the actual package count, update or remove the manual shopping
   entry, and insert a movement in one RPC transaction. Recipe shortages
   are derived from the resulting stock, not decremented independently.
   No price is required and no fictional expense is created.
4. The operation ledger binds the reviewed payload to its UUID and actor.
   The RPC checks membership, locks the household and reloads the reviewed
   request and target metadata. Missing/deleted/reclassified entries and
   incompatible packages fail without writing. Replays return the original
   receipt. The client validates exact affected IDs and quantities and
   reconciles deleted shopping rows through the existing outbox.

This is a **v1 compatibility path**, not activation of normalized storage.
It uses location IDs in the request but writes legacy stock rows and
retains the existing stock UUID for known products. The new stock row
has no inferred barcode, category, price or default location. New products
with the same name at the same location require explicit existing-stock
selection; editing metadata or creating another package variant in the
same location remains in Vorrat. Existing expiry is shown for explicit
target selection, and a new placement initially has no expiry.

At the end of 08A the existing linked purchase action and receipt import
were not yet unified with this RPC. See the 08B update below. A receipt still does not fulfill the shopping list in this
phase. The UI explains the mutually exclusive checkout alternatives.
Directly generated needs (not stored manual items) retain their previous
behavior. No normalized purchase history table or v2 activation is included.
The shared server quantity helper can be used by subsequent receipt and
normalized acquisition paths.

For one planned recipe, review ingredients and add checked shortages from
the same list. **Fehlt**, **Prüfen** and **Da** keep missing quantities
separate from items that require manual review. With several planned recipes,
the shared checklist still combines quantities across recipes.

When a recipe describes an ingredient differently from the purchased stock,
open **Fehlende Zutaten** or the recipe's ingredient details and use
**Aus Vorrat auswählen**. Confirming saves the selected stock reference on
that recipe ingredient. It does not rename the ingredient, modify stock,
or complete a shopping-list entry. Availability is recalculated from actual
packages and their units. Search uses the stock name and location, including
ingredients stored in TK. Prepared dishes stored as freezer portions are
not stock products and cannot be bound as ingredients. The v1 client uses the existing guarded recipe
edit and rejects changes made against an outdated recipe.

## Validation and deployment

Run the normal JS suite, lint and build. The additive
`20261217_z_reviewed_shopping_purchase.sql` migration requires the previous
inventory migrations and must be applied to a disposable database first.
Then run `supabase/tests/reviewed_shopping_purchase.sql` with an existing
test auth user. It covers authorization, incompatible physical units,
injected rollback, partial/full fulfillment, stale requests and replay
after deletion. Run the existing shopping and pet consumption SQL tests
as well. The migration and test are not production execution authorization.

## 08B: linked purchases and calculated requirements

The current shopping UI uses the same review form and RPC for linked and
unlinked manual entries and for linked automatic stock requirements.
The previous direct quantity-confirmation action is no longer reachable
from the current app. Existing RPC names and outbox receipt validators
remain available to reconcile previously accepted operations.

- For a linked item, the stock placement is fixed by its ID; the review
  never offers a different product or placement. The acquired package
  count starts empty and must be entered explicitly. Unknown package
  capacity is allowed for a stock-count requirement; physical quantities
  still need compatible package metadata.
- Persisted linked manual/restock requests decrease by the actually
  acquired count or disappear when covered. Explicit mismatched counting
  units are rejected, including a changed pet restock unit.
- An automatic stock requirement is recalculated from confirmed stock
  and the current cooking plan under the household lock, using the
  existing requirement calculator. It is not independently decremented
  or persisted as a second purchase row. A stale or dismissed requirement
  is rejected. Acquiring more than requested is allowed: all acquired
  units enter stock and the derived remainder is zero.
- A linked checkbox decision is deleted in the same transaction. The
  operation receipt identifies the stock, list entry, movement and
  check decision, including absent rows, for authoritative reconciliation.
  Existing completed legacy purchase history is not deleted. The movement
  and operation ledger remain the durable record of the new purchase.

The new additive migration
`20261217_zz_reviewed_linked_shopping_purchase.sql` replaces only the
reviewed purchase function after 08A, preserving the old unlinked
request/receipt contract. Run both reviewed purchase SQL scripts in an
isolated test project, plus the existing automatic shopping, concurrent
inventory and pet-consumption tests. The new SQL fixture tests partial
and excess acquisition, stale/dismissed requirements, target conflicts,
idempotency and manual restock fulfillment. SQL execution is not part
of the JS test harness.

At the end of 08B, still outstanding: receipt-to-list review and atomic reconciliation (implemented in 09 below),
legacy free-ingredient derived requirements without a product reference
(which still require explicit manual resolution), the authoritative
normalized v2 writer and activation/migration. This bridge intentionally
does not add product/category master rows or modify the database contract
version. No production migration is authorized.

## 09: reviewed receipt checkout

The app now offers receipt checkout as the alternative to manual checkout.
OCR is a draft only. It suggests unique exact-name matches in the household
shopping list and stock; unknown or ambiguous descriptions can be assigned
manually. A product line requires an explicit stock or expense destination.
For stock, choose the actual placement (or a new product), enter a whole
number of acquired stock units and, when needed, the package capacity.
Receipt quantities are displayed as hints, not silently interpreted as
packages. The user can correct or remove matches. Non-product lines and
explicit expense-only lines affect the receipt total but never credit stock.

Multiple receipt lines explicitly matching the same shopping entry and
the identical stock target are grouped into one acquired-quantity movement.
Their original financial lines remain separate for receipt fingerprinting.
Partial manual requirements retain their remaining quantity; fulfilled
manual entries disappear. Calculated stock requirements refresh from the
confirmed inventory. Extra purchases credit stock without inventing a list
entry or a catalog record. Multiple unmatched lines for the same new product
must be consolidated in review before confirmation.

The additive migration `20261217_zzz_reviewed_receipt_purchase.sql` shares a
private locked stock-credit routine between both checkout RPCs. The new
`register_reviewed_receipt_purchase` contract validates the whole receipt,
serializes stock/list changes, validates stale expectations, and writes one
expense plus the stock movements and shopping updates in one transaction.
The immutable operation ledger protects retries, and receipt content
fingerprints are checked across the old and new receipt contracts. The
existing explicit duplicate override is retained for separately purchased
receipts with identical contents. Manual checkout has no receipt fingerprint:
the UI warns the user not to register the same purchase through both paths.
No receipt image is uploaded by this workflow.

The client verifies exact affected record identities and per-allocation
package and remaining quantities before reconciliation. New operations use
the reviewed RPC name, failing closed if the migration is absent. Previously
queued legacy receipt operations retain their original contract; the reviewed
flow does not create or update catalog price history/aliases.

Run the JS suite, lint and build. In a disposable Supabase test project,
install the three reviewed purchase migrations in order and execute all three
`supabase/tests/reviewed_*purchase.sql` scripts. The new SQL fixture covers
household isolation, stale and inconsistent matches, signed expenses,
purchase rollback, partial and grouped full fulfillment, replay and duplicate
receipt prevention. Verify the scanner on mobile and across household devices.
The SQL fixture is not executed by Vitest. Do not execute it against
production. The normalized storage contract remains inactive, and
unlinked automatic recipe requirements still require manual resolution.

## 10: cloud integration and safe recovery

The App integration suite exercises both checkout alternatives against a
fictional authoritative cloud snapshot, including the structured recipe
shortage → explicit shopping request → partial acquisition → final acquisition
→ recipe availability → fresh cloud load lifecycle. The receipt test
passes through the app's actual capture/review boundary with only the photo
and OCR mocked, verifies the RPC input, reconciles the credited stock,
deleted shopping row, movements and single expense, and verifies a fresh
load and replay of the immutable operation after a lost response.

An explicit first database rejection permits re-review of a manual purchase.
A later rejection after an uncertain submission is not proof of rollback:
the original operation UUID and request remain pending for reconciliation.
Durable queue discard is permitted for a first structured conflict or
definite SQL rejection; generic HTTP conflicts and conflicts after an
uncertain attempt remain retryable. Neither route may fall back to a
direct client stock upsert.

### Database validation checklist

No database fixtures are run by Vitest. Use a disposable Supabase project
with the preceding schema/migrations installed and a fictional auth user.
Never run fixture SQL in production. The version-1 compatibility gate
must be unpaused in the disposable household.

1. Apply, in order, only the new migrations not already installed:
   - `20261217_storage_contract_gate.sql`
   - `20261217_z_reviewed_shopping_purchase.sql`
   - `20261217_zz_reviewed_linked_shopping_purchase.sql`
   - `20261217_zzz_reviewed_receipt_purchase.sql`
2. Run `supabase/operations/reviewed_purchase_deployment_check.sql`.
   Every function and guard should report PASS. The check is read-only
   and can also be used to see what is currently installed.
3. Run each complete SQL fixture separately and verify its PASS result:
   `storage_contract_gate.sql`, `reviewed_shopping_purchase.sql`,
   `reviewed_linked_shopping_purchase.sql`, `reviewed_receipt_purchase.sql`,
   and `register_receipt_purchase.sql` from `supabase/tests`. The updated
   receipt fixture checks automatic stock needs and fingerprint compatibility
   with legacy queued receipts in both directions. Each uses rolled-back
   fictional fixtures; the scripts require an existing test auth user.
4. Repeat relevant existing recipe, inventory and pet-restock SQL tests.
   Test simultaneous confirmations using separate sessions and inspect
   ledger identities, not only the UI.
5. On a test deployment verify both purchase paths, shared-device refresh,
   cancellation, error feedback, and application reload. Test with and without
   the durable outbox and the additive storage gate, without changing version.
6. Only after passing validation and explicit production authorization,
   install the same migrations prior to deploying the new UI. Use the
   read-only deployment check and verify normal v1 operation. Do not execute
   fixtures or promote the storage contract in production.

The normalized storage boundary remains inactive. The successful JS tests
validate the version-1 bridge, not a normalized migration, database grants,
or server transaction execution. The version-2 write and cutover contracts
remain separate unfinished implementation work within this issue.
