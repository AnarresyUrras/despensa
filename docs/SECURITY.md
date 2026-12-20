# Supabase security maintenance (SEC-04)

## Current security boundary

The hosted client uses a public key plus the user session. Database row policies,
household membership and RPC authorization are the authority; the UI, Realtime
subscriptions or browser cache are not security controls on their own. Keep
service-role credentials on trusted server or isolated fixture paths only.
The isolated Cloud E2E suite and versioned SQL tests provide partial evidence,
not a complete RLS, Storage, Realtime or hosted-configuration audit.

New RPCs, the storage-contract gate, inventory ledgers and restock delivery
were added after SEC-04; review the migration and deployed grants for each
change. The original matrix below describes the **initial** scope, not the
complete set of application privileges. See [current baseline](PROJECT_BASELINE.md)
and [database maintenance](DATABASE.md).

## Historical scope

The permission-hardening migration follows the DB-01 baseline and limits privileges on the four application tables and four application functions. It does not change household data, Auth accounts, invitation codes, Storage contents, existing RLS expressions or Realtime configuration. The baseline remains immutable. No new dependencies or automatic production deployment are required.

| Application object | Required authenticated permissions |
| --- | --- |
| `households`, `household_members` | SELECT |
| `household_data` | SELECT, INSERT, UPDATE |
| `household_items` | SELECT, INSERT, UPDATE, DELETE |
| `create_household`, `join_household`, `is_household_member` | EXECUTE |
| `touch_household_items` | Internal trigger, not a client RPC |

Table access remains subject to household membership policies. No direct table or application RPC access is required for anonymous clients. The application does not use a service-role credential. Existing privileged administration through the dashboard is outside these API grants. The trigger remains installed; changing direct EXECUTE grants does not remove it. The identity sequence does not require direct API grants.

The private `household-files` bucket retains its 5 MiB limit, JPEG/PNG/WebP/PDF allowlist and membership-based path policies. No broad Storage grants are modified. Function search paths are limited to `pg_catalog, pg_temp`; existing function bodies use schema-qualified application and Auth references.

## Safe application procedure

1. Review the migration in Git. Do not execute the baseline against an existing project.
2. In a separate Supabase project containing only fictional test data, initialize the DB-01 baseline and configure the bucket as documented in `supabase/README.md`. Run `supabase/tests/security_checks.sql` to record the pre-migration result, then apply `20261208_harden_permissions.sql` and run the checks again. The baseline already restricts grants, so its initial failure may be limited to function configuration. Record actual results.
3. Test the normal application flows and cross-household access with independent fictional accounts. The checks are metadata assertions, not a substitute for API authorization tests. No production data may be used for testing.
4. Before an authorized production change, follow `docs/DATABASE.md`: verify a restorable backup, including Storage files, identify the target project and pause writes when appropriate. If no independent test environment or verified backup is available, defer deployment.
5. Apply only the reviewed new migration in the SQL Editor. Its explicit transaction and pre-commit assertions prevent partial permission changes if a check fails. Run the separate read-only checks afterwards. Verify normal authorized application behavior. Record the applied version privately.
6. If the migration fails, roll back any open transaction and inspect the error; do not broaden privileges blindly. After a successful commit, any corrective permission change must be reviewed as a new migration. Do not restore or overwrite household data to reverse a permission change.

## Verification matrix (historical checklist; repeat as applicable)

Use two fictional households A and B, separate users, an authenticated account without membership and an anonymous client. Check successful household creation/joining and normal inventory CRUD, legacy upsert, recipe upload/download, signed URL creation and file deletion. Verify that cross-household access, anonymous access and unauthorized membership changes are denied; a read may return no rows rather than an explicit error. Confirm that existing trigger and Realtime behavior remains functional. Test both authorized and unauthorized Realtime events, including deletions. Use no service-role key for client checks.

## Limits

The SQL checks verify effective table and function grants, denied column privileges, sequence and schema access, selected function configuration, RLS flags, expected policy names/roles/commands, bucket configuration and publication membership. They do not prove policy predicate semantics, actual RPC execution, invitation abuse resistance, signed URL authorization or complete Realtime isolation. Supabase documents special authorization behavior for Postgres Changes DELETE events; this needs separate validation and possibly a dedicated design change. No invitation lifecycle or Realtime redesign is included here. Do not publish production audit details or confidential information in public issues.

References: [PostgreSQL function security](https://www.postgresql.org/docs/current/sql-createfunction.html), [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html), [Supabase Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes).
