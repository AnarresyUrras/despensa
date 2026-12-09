# Atomic cooking and purchases — DB-03 (#8)

## Contract

The existing operation ledger stores the actor, complete request and receipt. `complete_cooking`, `register_purchase` and `set_shopping_done` each accept a household ID, operation UUID and business payload. The functions validate household membership before looking up a receipt. Internal helpers have no API execute privileges. Each workflow locks the household and current stock rows; it modifies inventory, movement history and related records within the same transaction. An error rolls back all writes, including the ledger claim. The same UUID and payload from the same actor returns the original receipt; conflicting reuse is rejected.

- **Cooking:** validates the selected weekly cooking slot, adds M/S portions, deducts tracked ingredients (opened packages first), records movements and removes that slot. As before, only available ingredients are deducted; shortages are returned to the existing shopping-list prompt, and untracked ingredients are skipped. New cooking selections have an instance UUID to distinguish reuse of the same slot. A stale selection or already removed slot is rejected, even with a different operation UUID.
- **Catalog purchases:** validates the selected store's latest recorded price, scales it to the current catalog pack size, records the expense and adds stock, creating a matching stock entry if needed. Different purchase UUIDs represent separate purchases; the server cannot infer whether two independently initiated purchases represent the same physical transaction.
- **Shopping completion:** sends an explicit desired state and the observed shopping entry; a stale entry is rejected rather than blindly toggled. A linked stock increment or reversal and its movement are part of the same transaction. As before, reversal removes only available closed packages. This does not resolve all automatic-list semantics (BUG-01).

All three reuse the existing in-memory retry UI. The UUID survives an ambiguous response while the session is active, and a confirmed operation is not sent again after a read or shopping-recalculation failure. Read current affected records, rather than overwriting them with a historical receipt. Automatic shopping recalculation remains separate and can still fail or conflict; the inventory mutation itself is not repeated in that case. No persistent outbox is introduced. Demo mode retains its local behavior.

## Validation

Apply `supabase/migrations/20261209_atomic_cooking_purchases.sql` **only to the test project** after the earlier DB-03 migrations. Run `supabase/tests/atomic_cooking_purchases.sql` in the same SQL Editor. The test creates a disposable household using an existing test identity, checks permissions, M/S, ingredient priority and shortages, replay, stale selections, price conversion, existing/new stock purchases, shopping completion/reversal, authorization and rollback, then rolls everything back. No additional credentials are needed. Simulated JWT claims in a privileged SQL session are not an end-to-end authorization or concurrency test.

Run `npm test -- tests/integration/atomic-inventory.test.jsx`, `npm test`, `npm run lint`, and `npm run build`. The new React integration tests use mock data. Test against the dedicated Supabase project before deployment. Do not execute test SQL in production.

## Remaining scope and risks

Existing general-purpose edits, direct new-item/meal creation (including ingredient deductions when creating a cooked dish), deletion and legacy clients still use the previous client write mechanism. These can race with RPCs. The named workflows are not a guarantee of application-wide atomicity. Real concurrent database/API tests, full pagination (DB-04), automatic shopping consistency (BUG-01), retention and historical corrections remain outstanding. The new per-operation movement rows and ledger grow over time. Do not merge or deploy this partial change until the remaining agreed DB-03 scope and recovery/deployment requirements have been reviewed. No production data is included or rewritten by the migration.

> This document describes the earlier phase. See [remaining entry points and release order](ATOMIC_INVENTORY_FINAL.md) for the final DB-03 changes and current validation requirements.
