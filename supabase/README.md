# Supabase schema and migrations

## Current installation

The existing database is already initialized. **Do not run the baseline or the legacy SQL files against it.** DB-01 records the application schema without changing production. No migration history has been written to the remote database.

The original `schema.sql`, `household_items.sql` and `update_kinds.sql` are retained as historical references. New installations should use `migrations/20261208_baseline.sql` instead of running these three scripts.

## New installation (optional)

Only use a separate, empty Supabase project for setup or testing. This baseline assumes Supabase-managed Auth, Storage, API roles, the `extensions` schema and the `supabase_realtime` publication already exist. It creates application tables and policies in one transaction, and refuses to run if any of the four application tables already exist. It has not been executed against a test database yet.

1. Review the baseline and confirm the target is an empty test project.
2. Apply the baseline in that project's SQL Editor as the database administrator. Stop on any error; do not bypass the guard.
3. In Storage, create the private bucket `household-files` with a maximum file size of 5 MiB (5,242,880 bytes) and allowed MIME types `image/jpeg`, `image/png`, `image/webp`, `application/pdf`. Use the Dashboard or Storage API, not direct writes to Storage metadata tables. The baseline creates the four object policies.
4. Configure the application with the test project's URL and public client key; keep production credentials separate.
5. Create fictional users and households through the application. Verify household creation, joining, inventory changes, synchronization and file attachments before using any new installation.

The baseline preserves the inspected application schema and row policies while explicitly limiting privileges for fresh installations. It is not a byte-for-byte dump of production grants or managed Supabase schemas. Full privilege, RPC and cross-household verification belongs to SEC-04.

## Future migrations

Add a new SQL file under `migrations/`, for example `YYYYMMDD_short_description.sql` (use a unique version; never edit an applied migration). Document its purpose, prerequisites, validation, recovery and application status in the PR and a private deployment record. Apply only the reviewed new migration, never the baseline again. See [database maintenance](../docs/DATABASE.md).


## Legacy meal identifier normalization (Issue #55)

Migration: `migrations/20261210_normalize_legacy_meal_ids.sql`

### Background

DB-04 introduced strict validation of cloud record identifiers.
Some historical meal records still used numeric JSON identifiers,
while their database identifiers were stored as text.

This mismatch caused the application to reject otherwise valid
cloud records and enter read-only mode.

### Resolution

Normalize existing numeric meal identifiers and meal references
to strings without changing their values.

The migration covers:

- Meal identifiers in `household_items`.
- Meal references in meal plans and cooking entries.
- Archived meal identifiers in `household_data`.

The migration preserves record identities, quantities, references
and archived array ordering. It is transactional and idempotent.

No application compatibility layer or schema changes are required.

### Prerequisites

- Existing application schema.
- Backup of affected records.
- No concurrent application writes during migration.
- Valid meal references.

### Production deployment

Applied manually on 2026-12-10.

- 13 active meal identifiers normalized.
- 6 active meal plan references normalized.
- 7 archived meal identifiers normalized.
- 178 active records verified with string identifiers.
- Production application functionality restored.

No application deployment was required.

### Regression tests

Test script: `tests/normalize_legacy_meal_ids.sql`

Run using psql against a dedicated, disposable test database only.

The script executes the actual migration and verifies record
preservation, identifier normalization, reference integrity,
archived array ordering and idempotency.

If a test fails, fictional fixtures may remain in the test database.
Never execute the regression script against production.

Automated SQL regression validation remains pending.

### Recovery

A validation error during migration causes the transaction to
be rolled back.

If recovery is required after a successful commit, use the
pre-migration backup of the affected records. Do not restore
numeric identifiers without considering the strict cloud
validation introduced by DB-04.

## BUG-01: Derived shopping requirements and durable decisions

### Migration order

Requires the existing application schema and all DB-03
inventory workflow migrations.

Apply the following migrations in order, exactly once:

1. migrations/20261211_confirm_shopping_purchase.sql
2. migrations/20261211_z_invalidate_shopping_decisions.sql

The first migration adds the atomic shopping purchase RPC.
The second introduces internal requirement calculation,
transactional locking and deferred decision reconciliation.

### Data impact

The purchase migration adds an RPC without rewriting existing
household records.

The invalidation migration flags existing incompatible
automatic completion decisions. It does not change inventory
quantities or delete purchase history.

The existing household tables and row-level security
policies are retained.

### Test environment validation

Run the following scripts only in the dedicated test project:

- tests/confirm_shopping_purchase.sql
- tests/invalidate_shopping_decisions.sql

The first script validates ten SQL test groups. The second
validates twelve SQL test groups. Both roll back their
fictional fixtures.

The developer reported successful execution of both suites
and the additional two-session purchase contention test.

Concurrency fixtures use committed fictional records and
must be explicitly removed after both sessions finish.

### Production deployment prerequisites

- Review both migrations and the final application changes.
- Verify a restorable backup before applying migrations.
- Confirm the target database and installed dependencies.
- Pause application writes during migration.
- Apply only migrations that have not already been installed.
- Verify the RPC, trigger configuration and household data.
- Deploy the compatible frontend and refresh active clients.

Do not execute the baseline or regression fixtures against
production.

Production deployment remains pending explicit authorization.

### Recovery

A failed migration transaction rolls back its changes.

After a successful migration, do not edit the applied SQL
file or blindly remove invalidation flags.

If recovery is required, pause writes and assess the
confirmed data and operation ledger. Use an independently
reviewed forward correction or the verified backup according
to the database maintenance procedure.

No automatic destructive rollback is included.

### Remaining limitations

DB-02 is still required for durable pending operations and
restart-safe synchronization. Dedicated API authorization
and broader multi-client stress testing remain separate
validation concerns.

## FREEZER-01 (#71): Configurable storage and portion transfers

### Prerequisites and migration order

Requires the existing household schema, DB-03 inventory workflows, and DB-02
outbox migrations through `20261211_zzzz_merge_catalog_price_observations.sql`.
Review and apply these three new migrations in order, exactly once:

1. `migrations/20261212_freezer_layout_kind.sql` — register `freezer_layout`
   records and extend the generic mutation RPC.
2. `migrations/20261212_z_freezer_layout_integrity.sql` — validate layout
   geometry, assignment references and occupied-compartment removal.
3. `migrations/20261212_zz_freezer_portion_locations.sql` — validate split meal
   distributions, enforce the optional unique preferred freezer, add the
   atomic `transfer_meal_portions` workflow and adapt existing inventory and
   meal-plan workflows.

These migrations do not backfill or rewrite existing meals. Split locations
are stored in the existing meal JSON only when needed. The last migration
also rejects existing duplicate preferred-freezer selections instead of
silently choosing a winner. Existing RLS remains in place. Direct API writes
that insert or update split meals are rejected; use the inventory workflows.
The coordinated frontend must support the new record kind and RPC before
allowing normal household writes again.

### Test project validation

Run only against a separate test project, with fictional users and data.

- `tests/freezer_layout_integrity.sql` and `tests/freezer_portion_locations.sql`
  are transactional regression scripts; their fictional fixtures are rolled
  back on success.
- `tests/freezer_layout_concurrency_setup.sql`, followed by
  `tests/freezer_layout_concurrency_a.sql` and `tests/freezer_layout_concurrency_b.sql`
  in separate concurrent sessions, then
  `tests/freezer_layout_concurrency_verify_cleanup.sql`.
- `tests/freezer_portion_concurrency_setup.sql`, followed by the two concurrent
  pairs `tests/freezer_portion_concurrency_1_a.sql` / `_1_b.sql` and
  `tests/freezer_portion_concurrency_2_a.sql` / `_2_b.sql` (complete the first
  pair before starting the second), then
  `tests/freezer_portion_concurrency_verify_cleanup.sql`.

Concurrency scripts create committed fictional fixtures and require explicit
cleanup. They check actual lock contention and the final persisted state.
The owner reported successful test-project execution. During development the
portion workflow regression exposed a JSON operator precedence error in
`_apply_inventory_workflow`; the unreleased migration was corrected to
parenthesize `(payload->'changes')` before subtracting the text array, and the
installed test function was repaired separately. The owner confirmed the
regression rerun. Do not rerun an already installed migration to repair it.

### Production deployment and recovery

Production application has not been authorized or verified. Before release:
verify the target database, dependencies, restorable database and Storage
backups, final PR-head CI and test-project results. Pause application writes,
apply only the unapplied reviewed migrations in order, verify the installed
functions, triggers, privileges and household data, and deploy the compatible
frontend before resuming writes. Refresh active clients and verify that no
pending old-client writes can overwrite the new representation. Check layout
persistence, partial transfers, recipe preservation and planned deductions in
an explicitly authorized smoke test.

A failed migration transaction rolls back that transaction. If an earlier
migration committed or a problem arises after deployment, stop writes and
review the actual database state. Use an independently reviewed forward
correction or a verified backup under the database recovery procedure. Do not
remove `portionLocations`, discard secondary quantities or downgrade clients
without first resolving split meal state. No destructive down migration is
provided. Record each applied migration privately and keep production-applied
migration files immutable.

## FREEZER-02 (#91): Optional compartments

Migration: migrations/20261212_zzz_freezer_optional_compartments.sql

Requires all FREEZER-01 migrations. Allows sparse grids without
rewriting existing household records or relaxing occupied-box
protection, household isolation or concurrency guarantees.

Validate using tests/freezer_optional_compartments.sql and
the FREEZER-01 concurrency setup, session A and cleanup scripts,
with tests/freezer_optional_compartments_concurrency_b.sql
as session B.

Use an isolated test database for regression fixtures.
Before production deployment, verify backups and installed
prerequisites, pause writes, apply the reviewed migration,
deploy the compatible frontend and refresh active clients.

Do not restore the full-grid restriction while sparse layouts exist.
Production deployment verification must be recorded separately.
