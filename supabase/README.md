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
