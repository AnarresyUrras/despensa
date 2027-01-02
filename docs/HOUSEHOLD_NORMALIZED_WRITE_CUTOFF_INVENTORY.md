# #322 normalized writes: source inventory for strict cutover

**Scope:** the 41 fixed normalized mutation routes, their exceptional shared
helpers, and separate consumption reconciliation; source-only, not an
exhaustive deployed privilege or dependency audit. Source baseline: the
validated additive session-boundary migration through 20270227 on
`feature/322-household-membership`. No household records, credentials,
live projects or grants were changed. Every proposed guard still needs
exact-body review, SQL regression, real API denials (including old
completed receipts) and the existing full authenticated matrix. Fingerprints
are the first 12 hex digits of SHA-256 over the UTF-8 CREATE statement
from the linked line through its closing dollar quote and semicolon,
excluding the trailing newline. Later dynamic patches must be applied
separately when comparing effective definitions (for example 20270208
adds cartChecked to linked manual deletion).

The first cutoff prototype uses an inactive, test-only strict flag and a
private transaction/actor/household/member/operation/workflow marker. A
guard must precede all data/receipt reads and changes that authorize an
old route. In the common shape, retain existing membership -> storage
contract -> household locks and insert a checked guard immediately after
the household lock and any associated `IF NOT FOUND` check, before
business validation or receipt lookup. Never insert into the declaration
section or overwrite the `FOUND` value used by an existing check.

## Direct normalized mutation routes (37)

All are `SECURITY DEFINER` in the source, with the three original lock
classes and the first reference to the operation receipt before a possible
replay. The ordinary guard point is the household lock, not the receipt
lookup. The lock and receipt line numbers below are source landmarks, not
an executable patch. The route signature is generally
`(uuid, uuid, jsonb) -> jsonb`; the actual named arguments and returned
business receipt remain unchanged. Review source hashes and effective ACLs
on the exact isolated catalog before producing migrations.

- [`add_normalized_manual_shopping_item`](../supabase/migrations/20270108_normalized_manual_shopping_add.sql#L5) — household lock 27; receipt read 37; source fingerprint `5b54e44af75d`.
- [`add_normalized_recipe_shortages`](../supabase/migrations/20270206_linked_recipe_shopping.sql#L216) — household lock 251; receipt read 261; source fingerprint `115d4e0d7f7d`.
- [`add_promotion_to_shopping`](../supabase/migrations/20270212_active_promotions.sql#L75) — household lock 96; receipt read 107; source fingerprint `ab461371f21f`.
- [`adjust_normalized_closed_stock`](../supabase/migrations/20261224_storage_v2_closed_stock_adjustment.sql#L4) — household lock 34; receipt read 48; source fingerprint `b7146763444d`.
- [`adjust_normalized_freezer_portion`](../supabase/migrations/20270116_unified_freezer_portions.sql#L6) — household lock 33; receipt read 46; source fingerprint `d8d82cb41b4b`.
- [`assign_normalized_recipe_stock`](../supabase/migrations/20270206_linked_recipe_shopping.sql#L859) — household lock 890; receipt read 903; source fingerprint `e164f2bc624c`.
- [`clear_normalized_completed_shopping_items`](../supabase/migrations/20270112_normalized_shopping_completed_cleanup.sql#L6) — household lock 36; receipt read 46; source fingerprint `e68417bd1b25`.
- [`clear_normalized_freezer_batch`](../supabase/migrations/20270121_clear_normalized_freezer_batch.sql#L5) — household lock 27; receipt read 34; source fingerprint `e82ec90df7bb`.
- [`clear_normalized_meal_plan_history`](../supabase/migrations/20270118_normalized_meal_plan_history.sql#L6) — household lock 32; receipt read 42; source fingerprint `cae417b9abdb`.
- [`complete_normalized_dated_meal_plan`](../supabase/migrations/20270119_normalized_due_meal_plan.sql#L19) — household lock 44; receipt read 60; source fingerprint `1901d42688ad`.
- [`confirm_normalized_recipe_purchase`](../supabase/migrations/20261224_zzzzz_storage_v2_recipe_purchase_package_details.sql#L4) — household lock 49; receipt read 64; source fingerprint `aebd4b776d1e`.
- [`correct_normalized_purchase_packages`](../supabase/migrations/20270218_historical_package_correction.sql#L5) — household lock 30; receipt read 40; source fingerprint `c41edbc4a331`.
- [`create_existing_normalized_stock`](../supabase/migrations/20270107_existing_normalized_stock.sql#L5) — household lock 41; receipt read 86; source fingerprint `3121a2fc1cda`.
- [`create_normalized_freezer_batch`](../supabase/migrations/20270226_household_membership_attachment_boundary.sql#L215) — household lock 235; receipt read 273; source fingerprint `6c0cfb9dc803`.
- [`create_normalized_manual_stock`](../supabase/migrations/20270102_normalized_manual_stock.sql#L5) — household lock 47; receipt read 96; source fingerprint `3aca844b5df4`.
- [`delete_normalized_manual_shopping_item`](../supabase/migrations/20270206_linked_recipe_shopping.sql#L554) — household lock 583; receipt read 592; source fingerprint `f3d2c9585a4f`.
- [`delete_normalized_stock`](../supabase/migrations/20270106_normalized_stock_deletion.sql#L6) — household lock 35; receipt read 43; source fingerprint `e5fe963d0392`.
- [`edit_normalized_freezer_ingredient`](../supabase/migrations/20270129_edit_normalized_freezer_ingredient.sql#L5) — household lock 26; receipt read 44; source fingerprint `8a5e448af82c`.
- [`edit_normalized_manual_shopping_item`](../supabase/migrations/20270110_normalized_manual_shopping_edit.sql#L5) — household lock 30; receipt read 49; source fingerprint `02fd5d1c1444`.
- [`edit_normalized_stock`](../supabase/migrations/20270103_normalized_stock_edit.sql#L5) — household lock 45; receipt read 59; source fingerprint `44141f19f4c2`.
- [`manage_normalized_pantry_location`](../supabase/migrations/20270105_normalized_pantry_location_lifecycle.sql#L6) — household lock 33; receipt read 59; source fingerprint `ce696874a0f1`.
- [`move_normalized_pantry_stock`](../supabase/migrations/20270215_normalized_pantry_stock_transfer.sql#L6) — household lock 59; receipt read 77; source fingerprint `e748a677b9f4`.
- [`move_normalized_stock_to_freezer`](../supabase/migrations/20270101_storage_v2_stock_freezer_placement.sql#L5) — household lock 32; receipt read 46; source fingerprint `6ac1633c7827`.
- [`mutate_normalized_catalog_offer`](../supabase/migrations/20270217_catalog_package_correction.sql#L7) — household lock 42; receipt read 53; source fingerprint `2c3f16904f96`.
- [`mutate_normalized_freezer_layout`](../supabase/migrations/20270123_normalized_freezer_layout.sql#L5) — household lock 28; receipt read 39; source fingerprint `0a3654639452`.
- [`mutate_normalized_recipe`](../supabase/migrations/20270226_household_membership_attachment_boundary.sql#L48) — household lock 78; receipt read 95; source fingerprint `8f05f72af6ec`.
- [`mutate_normalized_restock_shopping_item`](../supabase/migrations/20270130_normalized_restock_shopping_lifecycle.sql#L6) — household lock 45; receipt read 62; source fingerprint `fd723b874146`.
- [`register_normalized_purchase`](../supabase/migrations/20270216_delivery_invoice_purchase.sql#L68) — household lock 90; receipt read 91; source fingerprint `7e9ebf1a9004`.
- [`save_normalized_kitchen_layout`](../supabase/migrations/20270213_kitchen_storage_objects.sql#L157) — household lock 190; receipt read 205; source fingerprint `20d756cea849`.
- [`save_normalized_kitchen_layout_with_locations`](../supabase/migrations/20270214_kitchen_auto_locations.sql#L7) — household lock 40; receipt read 57; source fingerprint `89a23ab4492a`.
- [`set_normalized_cooking_slot`](../supabase/migrations/20270206_linked_recipe_shopping.sql#L708) — household lock 737; receipt read 752; source fingerprint `73efbe207f98`.
- [`set_normalized_dated_meal_plan`](../supabase/migrations/20270117_normalized_dated_meal_plan.sql#L6) — household lock 36; receipt read 58; source fingerprint `e9bdd04aeed3`.
- [`set_normalized_manual_shopping_checked`](../supabase/migrations/20270208_recipe_shopping_cart.sql#L5) — household lock 30; receipt read 40; source fingerprint `af326dfd8526`.
- [`set_normalized_shopping_recommendations`](../supabase/migrations/20270205_normalized_shopping_recommendations.sql#L18) — household lock 59; receipt read 68; source fingerprint `719de6b467bc`.
- [`set_normalized_shopping_suggestion_visibility`](../supabase/migrations/20270113_normalized_shopping_suggestion_visibility.sql#L61) — household lock 88; receipt read 110; source fingerprint `7576aea25e8c`.
- [`transfer_normalized_freezer_portions`](../supabase/migrations/20270116_unified_freezer_portions.sql#L94) — household lock 124; receipt read 142; source fingerprint `04dd3541be04`.
- [`void_normalized_expense`](../supabase/migrations/20270127_void_normalized_expense.sql#L18) — household lock 48; receipt read 59; source fingerprint `883a0bdd4f7f`.

## Aliases, shared helpers and reconciliation

Four SQL-language definer wrappers delegate to PL/pgSQL. Do **not**
search for a nonexistent lock in those wrappers. Gate in the reviewed
helper (using the exact public purpose) before receipt access, taking
the existing membership/contract/household locks. A helper shared with
V1 must not inadvertently require a V2 marker for an authorized V1 call.
The following source landmarks also include the shared legacy cooking
implementation, the callable legacy meal-plan completion and the
consumption helper. No blanket privilege revocation is proposed.

- [`_add_restock_shopping_item`](../supabase/migrations/20270125_normalized_restock_to_shopping.sql#L6) — household lock 47, 66; receipt read 56; source fingerprint `7408a6cbcde3`.
- [`_apply_inventory_workflow`](../supabase/migrations/20261215_zz_recipe_whole_package_cooking.sql#L103) — household lock 188; receipt read 177; source fingerprint `e40d313a5101`.
- [`_process_inventory_consumption_and_restock`](../supabase/migrations/20261223_storage_v2_consumption.sql#L161) — household lock 172; receipt read delegated/none; source fingerprint `c19e404b1364`.
- [`_rename_pantry_location`](../supabase/migrations/20270104_pantry_location_rename.sql#L35) — household lock 61; receipt read 78; source fingerprint `3e96736ecc80`.
- [`_run_normalized_cooking`](../supabase/migrations/20270206_linked_recipe_shopping.sql#L809) — household lock 830; receipt read delegated/none; source fingerprint `99843d65bd33`.
- [`add_normalized_restock_shopping_item`](../supabase/migrations/20270125_normalized_restock_to_shopping.sql#L141) — household lock delegated/none; receipt read delegated/none; source fingerprint `a85bb2f5b52f`.
- [`complete_meal_plan`](../supabase/migrations/20261212_zz_freezer_portion_locations.sql#L592) — household lock 630; receipt read delegated/none; source fingerprint `4661ce5d717d`.
- [`complete_normalized_cooking`](../supabase/migrations/20261229_storage_v2_cooking.sql#L167) — household lock delegated/none; receipt read delegated/none; source fingerprint `e6999e885597`.
- [`reconcile_inventory_consumption`](../supabase/migrations/20261214_zzzzzz_pet_restock_episodes.sql#L159) — household lock 172; receipt read delegated/none; source fingerprint `4039090c0d13`.
- [`recook_normalized_meal`](../supabase/migrations/20261229_storage_v2_cooking.sql#L171) — household lock delegated/none; receipt read delegated/none; source fingerprint `3644a17ea712`.
- [`rename_normalized_pantry_location`](../supabase/migrations/20270104_pantry_location_rename.sql#L156) — household lock delegated/none; receipt read delegated/none; source fingerprint `10419f2b683d`.

## Exceptions that change the implementation strategy

- `complete_normalized_cooking` and `recook_normalized_meal` delegate
  through `_run_normalized_cooking` with internal action names
  `complete_cooking` / `recook_meal`. Gate before the helper inserts
  the existing V2 storage marker. Do not equate internal action name or
  legacy storage marker with the public scoped workflow. The underlying
  `_apply_inventory_workflow` inserts/reads the operation ledger
  **before** its own household lock. Its legacy public wrappers therefore
  require separate assessment; a guard only after the late lock is unsafe.
- `create_normalized_freezer_batch` accesses the operation ledger to skip
  volatile validation on retry, then uses `_apply_inventory_workflow`
  with `create_cooked_meal`. Guard before the first receipt existence
  check; do not make a new operation ID for an old replay.
- `rename_normalized_pantry_location` invokes
  `_rename_pantry_location(...,2)`; its V1 wrapper uses version 1. The
  helper selects a different action and data kind by storage version.
  Preserve version/permission checks and ensure neither wrapper can reuse
  another purpose.
- `add_normalized_restock_shopping_item` delegates
  `_add_restock_shopping_item(...,true)`. The helper has multiple
  household locks and supports legacy mode. Gate at the first correct
  lock boundary before lookup; keep both existing versions' logic.
- `save_normalized_kitchen_layout_with_locations` calls the older
  `save_normalized_kitchen_layout` using a fresh **server-generated**
  operation UUID after releasing its V2 storage marker. A marker bound
  only to the parent's UUID cannot authorize this child. Prefer a private
  fixed internal helper or an explicitly minted child scope with a
  designated parent, child purpose and exact child UUID. Never authorize
  every operation from the same household/transaction. Validate parent
  retry, rollback, nested scope release, old child receipt denial and
  exactly-once generated locations. Also protect historical receipt reads
  later in the parent used for provenance and cleanup.
- `complete_normalized_dated_meal_plan` calls the exposed legacy
  `complete_meal_plan(uuid,text)`, which has no operation UUID.
  Its direct route must be gated in strict mode even if it is only a
  business helper in normalized usage. The child needs a fixed, typed
  purpose with the exact plan ID, not arbitrary access to legacy writers.
- `register_normalized_purchase` reads its receipt immediately after the
  household lock, uses a purchase-specific request shape and returns the
  original result. Preserve exact request/response semantics rather than
  imposing a new generic envelope.
- `reconcile_inventory_consumption(uuid)` has no operation receipt ID.
  It locks membership and household before scanning rules, then calls
  `_process_inventory_consumption_and_restock`. A strict scope must
  verify the storage contract as well for client-triggered reconciliation.
  The daily worker uses separate trusted server execution. Review its
  effective grants and lock ordering; do not use null actor or
  service-role as an unconditional bypass.

## Safe implementation order

1. After the single-route real pool proof, create additive gated
   infrastructure with absent strict flag, no public toggle, fixed typed
   entry point, marker restricted to exact checked membership and current
   session. Lock scope and business path in the same transaction. Old
   compatibility remains active by default; no real household transition.
2. Start with stand-alone shopping add/edit/check/delete/clear and then
   independent inventory/plan workflows. For each, validate new/replayed
   operations, direct old denial (before data/receipt read), invalid
   payload rollback, peer unchanged, wrong instance and expired/old Auth
   session. Retain the existing storage marker and write guards.
3. Handle alias helpers, nested kitchen/plan calls and reconciliation in
   separate reviewed groups. Ensure same actor cannot mint a child scope
   through the API. Review effective privileges of all legacy wrappers and
   helper functions, trigger/view/OID dependencies, and audit direct
   settings/table/read/Storage/Realtime routes separately.
4. Only after every route is proven, coordinate client upgrade, deny old
   protocols and signing, reconcile pending old operations, and eventually
   implement removal. No retirement or hosted migration is enabled here.

This inventory covers the source paths named by the existing scoped
workflow dispatcher, not all externally callable methods. Read-only
metadata inventory `scripts/audit-membership-cutover.sql` remains
necessary against the actual migrated isolated catalog; no source-only
claim that production is safe.
