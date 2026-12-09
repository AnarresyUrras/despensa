# Atomic inventory operations — DB-03 phase 1 (#8)

## Server contract

`adjust_inventory_quantity(p_household_id, p_operation_id, p_item_id, p_quantity, p_delta)` adjusts one existing stock or meal record. Use `closed` or `opened` for stock, `M` or `S` for portions, and a nonzero signed integer delta. The function checks membership, locks the row, validates the resulting quantity, updates the record and inserts one movement in the same transaction. Invalid input, insufficient quantities and movement failures roll back all writes. The operation UUID is unique per household; repeats from the same actor with the same request return the original receipt with `replayed: true`. Different inputs or actors cannot reuse the UUID.

The `inventory_operations` ledger has RLS enabled and no API table privileges or policies. Only authenticated clients can execute the RPC. The function explicitly checks membership and uses a restricted search path. The ledger contains no production exports. Keep receipts for idempotency; retention is a future decision. Tests remove only their disposable inventory/movement rows; their ledger receipts remain in the test project.

## Validation

Apply `supabase/migrations/20261209_atomic_inventory.sql` in the dedicated test project only. Run `node supabase/tests/atomic_inventory.mjs` from the repository root with `.env.security.local`, `.env` and the same `SEC04_TEST_REF`, `SEC04_A_EMAIL`, `SEC04_A_PASSWORD`, `SEC04_B_EMAIL`, `SEC04_B_PASSWORD`, `SEC04_D_EMAIL`, `SEC04_D_PASSWORD` environment variables used for SEC-04. Never use production credentials or data. The test uses two independent clients for account A, separate household B and nonmember D. It tests concurrent deductions, the last portion, duplicate delivery, conflicting operation IDs, quantities, movement rollback and unauthorized access. The script requires the existing Supabase JavaScript client, not new dependencies. Record actual RED/GREEN results; syntax checking is not database execution.

## React integration (phase 1)

The existing stock consumption buttons, existing-stock barcode and offer increments, and M/S portion controls now call the RPC in cloud mode. Demo mode retains its local behavior. New items continue to use the existing creation workflow. The RPC movement note describes the adjusted quantity type rather than the original barcode/offer source.

A failed or ambiguous adjustment retains its UUID in memory and shows an explicit retry button; there is no automatic replay or persistent outbox. A confirmed adjustment is never sent again merely because reconciliation failed. Reconciliation reads current records rather than applying a historical receipt, checks the session and household scope, and repeats a read if a matching realtime event arrives during it. Delayed realtime delivery outside that window remains a limitation. An explicit database rejection clears the pending operation without an absolute-write fallback. Pending operations are discarded on session reset or page reload; after an ambiguous failure, check the cloud state before starting a new operation after a reload.

For stock adjustments the existing automatic shopping calculation runs after the inventory transaction. Only shopping rows are persisted by this calculation. A failed shopping write is reported separately from the already confirmed inventory change. Shopping consistency across devices is still tracked in BUG-01.

RPC movements are not merged into existing client-side daily aggregates; the UI still groups movements for display. Existing retention behavior remains unchanged. The new individual log rows accelerate growth toward the existing query limit: complete pagination (DB-04) and review log retention before production rollout.

## Remaining work and validation

Direct quantity edits, new-item creation, plan completion, cooking and purchases still use the legacy write path and can conflict with atomic operations. This is a partial implementation of DB-03, not a guarantee of application-wide concurrency safety. Do not deploy the migration or frontend to production yet. Apply the migration in the test project first; never use production data for tests. The React tests use a mocked Supabase client and require no account credentials. Run `npm test`, `npm run lint`, and `npm run build`. Real concurrent database and authorization tests remain necessary before completing DB-03. Record actual results separately; the presence of a test is not evidence that it passed.

> This document describes the earlier phase. See [remaining entry points and release order](ATOMIC_INVENTORY_FINAL.md) for the final DB-03 changes and current validation requirements.
