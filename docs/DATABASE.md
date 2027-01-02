# Database maintenance

## Current operating boundary

Use the [versioned migrations](../supabase/migrations), not the legacy schema
files, to reason about upgrades. The latest client remains on v1 in production
at the [project baseline](PROJECT_BASELINE.md). The additive storage gate, v2
planning/reader and selected v2 writer migrations are not an authorization to
cut over a household. Keep a private deployment record and verify the actual
installed prerequisites before applying SQL. A file in Git is not proof that
its migration is installed everywhere.

## Historical baseline and scope

DB-01 (#6) records a schema baseline derived from the December 8, 2026 metadata inspection and the historical repository SQL. The existing cloud database is not changed. The baseline is intended only for new Supabase projects, not for upgrading or restoring an existing one.

| Application table | Purpose |
| --- | --- |
| `households` | Household identity and invitation metadata |
| `household_members` | Membership and household roles |
| `household_data` | Legacy JSON data retained for compatibility |
| `household_items` | Individual inventory, meal, shopping and other domain records |

That historical inspection contains 20 columns, 12 constraints, six indexes, four functions, one update trigger, six application row policies, four Storage policies and two Realtime publication entries. RLS is enabled on all four application tables. The private recipe attachment bucket configuration is documented in [Supabase setup](../supabase/README.md).

The baseline retains the existing table definitions, constraints, policies, function behavior and trigger. It uses explicit least-privilege grants for new installations rather than copying all observed grants. Replica identity for `household_items` is taken from the historical SQL; the inspection did not capture replica identity, sequence ACLs, function ACLs, schema ACLs, ownership, extension locations or inherited role privileges. Those details and actual API authorization require separate verification (SEC-04). Supabase-managed schema and Auth settings are outside this baseline.

## Manual migration procedure

Migrations are reviewed in Git. Production changes may be applied manually through the Supabase SQL Editor after authorization. Docker and the CLI are optional for that workflow; use a disposable PostgreSQL/Supabase environment as appropriate to the test. The PR pipeline does not execute the production migration set.

1. Create a branch and a new versioned SQL file. State the expected existing schema, affected objects, data impact and recovery steps. Prefer additive changes and explicit transactions. Never drop or recreate existing household tables to apply a migration.
2. Review the migration in a PR. Validate against fictional data in a separate project before any production change. If no test environment is available, defer the database change rather than experimenting on production.
3. Before an authorized production change, make and verify a restorable backup; confirm the target project and pause application writes when needed. Record the migration version and date privately.
4. Apply only the new migration once. Verify the resulting schema, record counts, existing household data, access policies and application behavior. Roll back on failure using the reviewed recovery procedure; never rerun the baseline.
5. Keep the SQL file immutable after application. Make corrections in a new migration.

## Backup and recovery

See the [native-first backup and recovery runbook (#324)](BACKUP_RECOVERY.md) for provider retention, protected local copies, offline integrity verification and the isolated fictional restore rehearsal.

A schema baseline is **not** a data backup. Use the Supabase Dashboard database backup facility if the project's plan provides downloadable backups. Otherwise use a logical database export with a compatible native `pg_dump` client (no Docker required), following the official backup guide. Keep connection credentials out of commands stored in shell history and out of Git; use a secure password prompt or protected credential configuration. A partial CSV export is useful for individual tables but is not a complete restorable database backup.

Database backups do not contain the actual file contents in Supabase Storage. Back up recipe photos and PDFs separately through authorized Storage access, preserving object paths. A complete recovery plan must account for Auth identities, household relationships, database data and corresponding file objects.

Store backups securely outside the repository. Verify recovery in an independent environment before relying on a backup. Never restore over production without explicit authorization, a recovery plan and a verified backup. No backup or restore has been performed by DB-01.

References:

- [Supabase database backups](https://supabase.com/docs/guides/platform/backups)
- [Storage bucket configuration](https://supabase.com/docs/guides/storage/buckets/creating-buckets)
- [PostgreSQL pg_dump](https://www.postgresql.org/docs/current/app-pgdump.html)

## Historical DB-01 validation and current limits

At the DB-01 checkpoint, the baseline has been statically compared with the metadata export and historical scripts. It contains no production records, credentials, personal information or destructive table resets. No such database execution or recovery was performed by DB-01 itself. Later changes added rollback-only SQL tests and isolated hosted browser validation; see [Testing](TESTING.md). This baseline audit does not repeat a fresh installation, backup restore, or all migrations against a hosted project. Do not treat successful application CI as database migration validation.
