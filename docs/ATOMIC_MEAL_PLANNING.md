# Atomic meal planning — DB-03 (#8)

## Behavior

`complete_meal_plan(p_household_id, p_plan_id)` checks household membership, locks the current plan and then the meal record, and updates stock, movement history and plan completion in the same PostgreSQL transaction. It uses the actual server state. The locked plan's `done` flag is the idempotency marker: repeated calls after completion do not deduct again. Existing completed plans are not reprocessed. A missing plan is a no-op.

The automatic midnight workflow remains client-triggered; there is no scheduler or persistent outbox. The database uses Europe/Berlin calendar days to prevent early completion. The client still detects due dates in its local time zone, so a client in another time zone may process a plan later. Medium portions are deducted before small portions. As before, if there are insufficient portions (or the meal no longer exists), deduct only what is available and mark the plan processed; store the actual deduction and shortfall in `plan.data.completion` and show a notice. Invalid stored quantities are rejected and leave the plan pending.

In cloud mode, React sends the plan ID rather than an absolute quantity, reads the current plan, meal and movement, checks the household/session and repeats the read if matching realtime events arrive during it. A failed completion or read can be retried on the next existing planning tick, using the same plan ID. Pending reconciliation is scoped to the current session and stored only in memory. Demo mode retains its local behavior. Plan completion does not introduce changes to shopping requirements; stock/cooking/shopping consistency is separate work.

## Validation and deployment

1. Apply `supabase/migrations/20261209_atomic_meal_planning.sql` in the dedicated **test** project only.
2. Execute `supabase/tests/atomic_meal_planning.sql` in that project's SQL Editor. It uses a disposable household, existing test account, a transaction and a rollback; no password prompts. The test checks RPC grants, membership, due dates, M/S priority, replay, insufficient portions, missing meals and rollback on movement insertion failure. Verify that no error occurred; the success notice is `DB-03 meal planning SQL checks passed`. The trigger is temporary in effect (rolled back with the transaction), not part of the migration. The tests simulate JWT claims in a privileged SQL session; they do not prove real API isolation or concurrent execution.
3. Run `npm test -- tests/integration/atomic-inventory.test.jsx`, `npm test`, `npm run lint`, and `npm run build`. The new React tests use a mocked Supabase client, no credentials. Check RED before applying the frontend change where practical.
4. Review the PR and CI. The migration must be applied before the updated frontend is deployed. Production deployment requires separate authorization and recovery review. Do not execute test SQL in production.

## Limitations

Two calls through this RPC serialize on the plan row, but legacy direct writes, older clients and plan recreation/reset can still bypass the idempotency marker. Close older client versions before relying on the new flow. Realtime delivery outside the reconciliation window and the existing query limit remain limitations. The existing 60-day cleanup remains separate. True concurrent database/API tests, atomic cooking and purchases, direct quantity edits, pagination and shopping consistency are outstanding. No claim is made that historical incomplete deductions have been repaired; this migration does not rewrite existing data.

> This document describes the earlier phase. See [remaining entry points and release order](ATOMIC_INVENTORY_FINAL.md) for the final DB-03 changes and current validation requirements.
