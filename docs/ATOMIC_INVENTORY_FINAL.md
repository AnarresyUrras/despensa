# Remaining atomic inventory entry points — DB-03 (#8)

## Behavior

The final additive migration extends the existing workflow engine without rewriting household rows. It introduces `recook_meal`, `create_cooked_meal`, `create_stock`, `add_catalog_stock`, `edit_inventory_item` and `delete_inventory_item`. All are authenticated-only RPCs; the internal helpers remain inaccessible to API roles. They share the existing operation UUID ledger, membership checks, locking, atomic movements and explicit in-memory retry flow.

- Recooking an empty recipe uses actual server state, consumes tracked ingredients and adds portions in one transaction. If a second client already filled the empty recipe, reject rather than overwrite its portions.
- Creating a cooked dish stores the dish, portions, chosen preparation date and ingredient deductions together. Uploading attachments is separate from the database transaction; retained uploads may need a later cleanup. Creation of a zero-portion recipe template does not consume stock and continues through the existing template workflow.
- Manual stock creation and new barcode entries insert unique records and movements. Catalog increments resolve the matching stock server-side under the household lock, including the case where another client already created it. Independently created manual product records are not automatically deduplicated.
- Edits compare the quantities present when the form opened and the old values of edited metadata fields with current locked server values. Unchanged metadata is preserved. Stale corrections are rejected; reopen the form to review current values before retrying. Legacy values that do not match normalized client representations may also require review. Deletion checks the displayed quantities before removing the item and logs the actual amount atomically. Attachments are retained.
- Cloud movement history is append-only for the inventory workflows; display grouping remains unchanged. Automatic shopping-list calculation remains a separate write and its cross-device consistency belongs to BUG-01. Demo mode retains its local behavior.

## Validation and release order

Run the following migration files in dependency order, **only when not already installed**. The first three may already exist in the test project. The filenames share a date and alphabetical sorting is NOT dependency order.

1. `20261209_atomic_inventory.sql`
2. `20261209_atomic_meal_planning.sql`
3. `20261209_atomic_cooking_purchases.sql`
4. `20261209_z_atomic_inventory_finalize.sql`

Run `supabase/tests/atomic_inventory_finalize.sql` in the dedicated test project's SQL Editor. It creates a disposable household, tests replay, recooking, ingredient deductions, stale edits/deletion, new records, catalog stock, grants, authorization and transaction rollback. Its test fixture is fully rolled back. Re-run the existing `atomic_meal_planning.sql` and `atomic_cooking_purchases.sql` checks after replacing the shared workflow function. The earlier real-client quantity test is `supabase/tests/atomic_inventory.mjs`; it needs the dedicated test accounts and must never target production. SQL claim simulation does not establish real API concurrency or isolation.

Run the focused integration tests and then `npm test`, `npm run lint`, and `npm run build`. Validate the real app against the test project, including two clients consuming the same item. Record actual results. Keep all changes on the existing DB-03 branch and PR #44. After CI and recovery review, apply only pending migrations in production before merging the frontend; do not run tests in production. Close #8 only when the agreed acceptance criteria and any explicitly accepted limitations are recorded.

## Remaining limitations

No persistent outbox: pending UUIDs are held only in memory. Reloading after an ambiguous failure requires checking confirmed server state before repeating an operation. Older clients, unrestricted member writes and unrelated legacy paths can bypass RPC behavior; refresh all clients after deployment. Independent physical purchases with different UUIDs cannot be deduplicated automatically. Full pagination (DB-04), history/ledger retention, automatic shopping-list consistency (BUG-01), historical repairs, and true concurrent database/API authorization tests remain separate requirements or must be explicitly accepted before closing. Existing cloud query limits can hide records; do not infer missing data from truncated lists. The database migration contains no production exports and does not change existing records when installed.
