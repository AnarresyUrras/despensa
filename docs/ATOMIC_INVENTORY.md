# Atomic inventory operations — DB-03 phase 1 (#8)

## Server contract

`adjust_inventory_quantity(p_household_id, p_operation_id, p_item_id, p_quantity, p_delta)` adjusts one existing stock or meal record. Use `closed` or `opened` for stock, `M` or `S` for portions, and a nonzero signed integer delta. The function checks membership, locks the row, validates the resulting quantity, updates the record and inserts one movement in the same transaction. Invalid input, insufficient quantities and movement failures roll back all writes. The operation UUID is unique per household; repeats from the same actor with the same request return the original receipt with `replayed: true`. Different inputs or actors cannot reuse the UUID.

The `inventory_operations` ledger has RLS enabled and no API table privileges or policies. Only authenticated clients can execute the RPC. The function explicitly checks membership and uses a restricted search path. The ledger contains no production exports. Keep receipts for idempotency; retention is a future decision. Tests remove only their disposable inventory/movement rows; their ledger receipts remain in the test project.

## Validation

Apply `supabase/migrations/20261209_atomic_inventory.sql` in the dedicated test project only. Run `node supabase/tests/atomic_inventory.mjs` from the repository root with `.env.security.local`, `.env` and the same `SEC04_TEST_REF`, `SEC04_A_EMAIL`, `SEC04_A_PASSWORD`, `SEC04_B_EMAIL`, `SEC04_B_PASSWORD`, `SEC04_D_EMAIL`, `SEC04_D_PASSWORD` environment variables used for SEC-04. Never use production credentials or data. The test uses two independent clients for account A, separate household B and nonmember D. It tests concurrent deductions, the last portion, duplicate delivery, conflicting operation IDs, quantities, movement rollback and unauthorized access. The script requires the existing Supabase JavaScript client, not new dependencies. Record actual RED/GREEN results; syntax checking is not database execution.

## Integration still required

This migration is additive and is not yet used by the React application. Do not deploy it to production yet. Existing direct writes can still overwrite RPC changes, so passing server tests alone does not establish application-wide concurrency safety. Before enabling the RPC in the app, integrate quantity controls with the existing session and mutation guards, reconcile confirmed records without applying stale retry receipts, preserve manual retry IDs in memory, and preserve automatic shopping recalculation. Review direct quantity edits, barcode increments, meal planning, purchases and cooking to avoid conflicting absolute writes. Current movement grouping occurs in the UI; the new RPC appends individual movement rows instead of modifying daily aggregates. Review pagination and retention before enabling it (DB-04). No persistent outbox is introduced. Existing client-side behavior, data and permissions remain unchanged in this phase.
