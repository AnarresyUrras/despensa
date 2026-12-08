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
