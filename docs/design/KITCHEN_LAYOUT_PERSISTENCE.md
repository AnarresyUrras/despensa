# Kitchen layout persistence (#96)

## Record and save contract

The kitchen is one `household_items` record per household (`id: kitchen-layout:household`, `kind: kitchen_layout`). The record contains walls and furniture geometry, color and optional category IDs. Stock, categories and movements remain separate. A missing category association is displayed as unmapped; removing furniture never moves or deletes inventory.

The local/demo path commits the layout to the existing cache. The cloud path calls `save_kitchen_layout` through the existing guarded inventory-workflow coordinator, including the durable outbox when enabled. The request includes the exact layout observed when the editor opened (or null) and a validated replacement. The server verifies membership, serializes writes with the household lock, compares the previous JSON value and validates geometry and new mappings. It records the operation UUID and its receipt atomically with the layout. Clients reconcile the current row rather than relying on a historical receipt. Direct API writes to the layout are rejected. No migration rewrites existing household records.

A conflict is a rejected save, not permission to overwrite another device's changes. Cancel and reopen from the current confirmed layout before retrying an edited version. Unconfirmed saves retain the draft and use the existing retry/review mechanism. A new cloud save requires an active connection; an in-flight loss of connection follows existing outbox/operation recovery, without projecting an unconfirmed layout as saved. This deliberately does not implement offline kitchen editing persistence. Session/household changes unmount the inventory view and discard temporary UI state.

Walls and furniture use the existing 1–100 unit wall bounds and nonoverlapping integer geometry. Defensive limits: 50 walls, 200 furniture elements per wall, maximum serialized server layout size 1 MiB. The server allows an unchanged association whose category was subsequently removed; it rejects a new association to an unavailable category. Such existing mappings are displayed as unmapped.

## Deployment prerequisites

1. Apply `supabase/migrations/20261213_zz_kitchen_layout.sql` on an isolated Supabase test project with the previous migrations and at least one test auth account.
2. Run `supabase/tests/kitchen_layout_integrity.sql` in that project. Its fictional records are rolled back; never run it on production. Verify all PASS notices and the final result. Test actual simultaneous saves using two test sessions and verify that the second stale save is rejected.
3. Run all kitchen tests and the mandatory CI checks, including outbox and household cache isolation. Check a save/reload and remote update on two devices using an isolated test household; verify conflict and recovery, lost connection and inventory invariants.
4. Only after explicit authorization, apply the additive migration to production before deploying a client that writes kitchen layouts. The pre-feature client does not recognize the new record kind during cloud pagination. Ensure devices refresh to the new client before creating the first shared kitchen record. Do not remove the record kind while any stored kitchens exist. A rollback must preserve the layout data and support its record kind in the reader.

Database tests and deployment verification are required; mocked JavaScript tests do not establish SQL correctness or production readiness.

## Two-session concurrency verification

Use a dedicated test database with two fictional auth accounts and the complete migration chain. Execute `supabase/tests/kitchen_layout_integrity.sql` first. It also checks that a stale category association can be retained or cleared but cannot be newly assigned. Then:

1. Run `supabase/tests/kitchen_layout_concurrency_setup.sql` once.
2. Open two independent database sessions. Start `supabase/tests/kitchen_layout_concurrency_a.sql` and immediately start `supabase/tests/kitchen_layout_concurrency_b.sql` in the other session. A deliberately holds its transaction until it observes B blocked on it. If no concurrent waiter is observed within 25 seconds, the test is inconclusive, not successful. Run only on a test project; never use production accounts or data.
3. Require both PASS results. A commits the first layout and B must reject its stale initial-save request with PT409. Neither may change inventory or categories.
4. Run `supabase/tests/kitchen_layout_concurrency_verify_cleanup.sql` to verify the exact winning layout, preserved inventory, category, operation ledger and absence of movement records. It removes the named fictional fixture only after these assertions succeed. If either session fails, inspect the fixture and transaction state before retrying; do not blindly rerun setup or delete unrelated records.

These scripts complement the sequential stale-update checks; executing them against real PostgreSQL is required to establish concurrency behavior.
