# BUG-143 phase 07A — storage compatibility and migration gate

This is additive groundwork, not a cutover. It does not change inventory
kinds, stock data, recipes, purchase history, or existing household data.
Do not enable a pause or promote a household to version 2 in production.
The migration has to pass the database tests on a disposable Supabase
project before it may be considered for deployment.

## Server contract

`supabase/migrations/20261217_storage_contract_gate.sql` creates a protected
`household_storage_contracts` row for each existing and new household:

- `version = 1, writes_paused = false`: legacy behavior is permitted.
- `version = 1, writes_paused = true`: maintenance; legacy writes fail
  with PostgreSQL/PostgREST code PT423.
- `version <> 1`: this legacy contract cannot write; fail with PT426.
  Setting version 2 is not a valid activation procedure in this phase:
  there is no normalized writer or migration procedure yet.

No API role has direct table permissions. The membership-gated
`get_household_storage_contract(uuid)` returns only version and pause state.
An absent contract fails closed. The gate is applied by triggers, including
to SECURITY DEFINER RPC mutations, on the following tables:

- `household_items` (including direct upserts/deletes and old RPCs);
- `household_data` (including legacy fallback archive initialization);
- `inventory_operations` (including old replay attempts);
- `inventory_consumption_rules` and `inventory_restock_episodes` (including
  scheduled inventory processing).

The trigger holds a shared lock on a separate household contract row until
the write transaction ends; it does not add a competing lock on the
existing household row used by inventory/pet RPCs. An administrator's
short transaction updating the contract waits for in-flight guarded writes
and subsequent writers see the pause (or fail with a serialization error).
Lock both scopes for a household ID change. No client header, mutable
session setting, or service role can bypass the gate via an ordinary write.

The guard preserves an administrator's existing parent-household deletion
cascade. Such deletion, table-level privileged operations, mail delivery
reservations/preferences, auth/membership changes and storage attachments
are not controlled by this inventory mutation gate. Do not treat it as a
universal database maintenance lock. Coordinate them explicitly for a real
migration, including stopping external mail/Cron jobs before cutover.

## Client compatibility and durable operations

`src/services/storageContract.js` validates the RPC reply and distinguishes
ready, paused, unsupported and unavailable. The phase-07C optional cloud bootstrap check is documented in
[normalized runtime storage](normalized-storage-runtime.md). Keep
`VITE_STORAGE_CONTRACT_GATE_ENABLED=false` until the RPC is installed and
verified. When enabled, the client checks the contract before loading
caches or initializing legacy rows, before establishing readiness and
on reconnect; it intentionally blocks new offline admission during
this transition. A stale
client-side success cannot authorize writes; the database gate is the
final authority. Local cache and IndexedDB must not be deleted on pause,
upgrade or missing RPC.

PT423 and PT426 are retained as structured unknown outcomes in the durable
queue, rather than a discardable conflict or a definitive receipt
rejection. Bounded retries may exhaust, retaining the immutable operation
for manual review/resume. Older clients also classify these codes as
unknown unless another transport error masks them. A paused replay of an
already-committed operation is not evidence that the earlier operation
failed. Once compatible, resolve the exact original request against the
authoritative operation ledger. Never turn a blocked legacy request into a
new operation ID, alter its payload in place, or replay a stock delta
merely because receipt retrieval failed. Non-durable client intentions
cannot be recovered from a server count.

## Disposable database validation

Install the proposed migration in a dedicated test database with all
preceding migrations and a fictional Auth account. Then run
`supabase/tests/storage_contract_gate.sql` there. It tests default legacy
behavior, direct and RPC writes, per-household isolation, privilege
boundaries, pauses, preserved operation receipts, a successful resumed
replay and a simulated incompatible version. Fixtures are inside a
transaction ending in ROLLBACK. Never use production as a test database.

Also verify the readiness barrier with two SQL sessions in that disposable
project using a **dedicated disposable fixture household** with a known
active contract and an existing category item. Do not use any existing
user household. In session A begin a transaction and update that category
row without committing. In session B, attempt to set the fixture
contract's writes_paused to true inside a short transaction with a
short lock_timeout: the update must time out while A holds its shared
lock. Roll B back, commit A, repeat B's short transaction and commit it.
Any legacy write in A after the pause must now fail with PT423; an
unrelated fixture household remains writable. Restore the fixture to
active v1 and remove only the explicitly created fixture. This concurrency
test requires two sessions; it is not verified by the single-session
rollback test. Do not combine freezing with taking inventory row locks
in the same pause transaction.

## Planned cutover (not implemented)

1. Finish normalized record validation, readers and all authoritative
   writers, including receipt, cooking, shopping, furniture, pet rules
   and legacy history. Add a dedicated, narrowly authorized migration
   transaction that can write normalized records under the maintenance
   lock; do not add a general trigger bypass.
2. Install the additive gate while every household is active v1 and verify
   existing flows. Deploy compatible readers before normalizing data.
   Drain/review the outbox on participating devices; retain uncertain
   committed operations and preserve original IDs and receipts. Unknown
   offline devices cannot be assumed empty. Stop scheduled/external
   jobs, and make an independently restorable backup.
3. For each explicitly authorized household, pause writes in a **short
   separate transaction** that updates only its contract row. Once the
   pause commits, guarded inventory mutations cannot race the export.
   Audit the current household again under maintenance, including
   operations, archive state and all affected references.
4. In a separate atomic migration transaction, apply verified product and
   location mappings, preserve every real stock quantity and stock ID,
   retire original unreferenced mock catalogue records, adapt dependent
   references and verify invariants. Promote the version only after the
   migration and compatible writer/readers are ready. Keep legacy
   archive and operation replay safeguards; don't allow legacy clients
   to initialize default categories or overwrite normalized rows.
5. Verify the isolated test migration, rollback, clients, pending work
   and full cross-workflow regressions before an explicitly authorized
   production cutover. A failed transactional migration rolls back and
   leaves the gate paused; investigate before reopening. Before any
   normalized writes are admitted, rollback may restore verified v1 and
   reopen the gate. After normalized writes, merely lowering the version
   is unsafe: recover forward or restore and reconcile newer operations
   using a verified recovery plan.

Phase 07A has no normalized data migration or enabled schema promotion.
