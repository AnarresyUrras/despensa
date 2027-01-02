# Backup and recovery (#324)

Status: **local rehearsal and verification implemented; production backup
schedule, encrypted destination, and managed restore not verified here.**
No production copy, configuration change, scheduled task, cloud clone, or
restore is authorized by this document.

## Native-first plan

Supabase's [backup guide](https://supabase.com/docs/guides/platform/backups)
(updated 30 December 2026) describes daily database backups with a seven-day
window on Pro. Check the actual project's newest successful backup, type and
retention in Database > Backups. A physical snapshot is restorable through
Supabase, not a file that can simply be downloaded. It does not contain
Storage object bytes. A deleted project loses its provider-held backups.

Do not turn on PITR: it is now listed as compatible with all compute sizes,
but is a separate paid add-on (seven days approximately USD 100/month at
the checked date) and replaces the normal daily backups. Check the price
again before ever proposing it. [PITR usage](https://supabase.com/docs/guides/platform/manage-your-usage/point-in-time-recovery).
A new restored hosted project also incurs its own resource charges.
No new services, storage subscriptions, upgrades, or paid recovery features
are part of this phase.

Proposed operating objectives, not measured promises:

| Component | Target and current limitation |
| --- | --- |
| Provider database | Daily success check; a recovery point up to 24h old if the daily schedule remains healthy. |
| Independent local copy (DB + file bytes) | Before migrations that can affect data or files and at least weekly after owner chooses a protected destination and operating window. A week of new/deleted files is potentially at risk until a more frequent complete copy exists. |
| Provider retention | Observe actual seven available daily points; keep private records of their timestamps and failures. |
| Local retention | Propose the two latest successful encrypted bundles plus the latest pre-change bundle during the rollout; do not remove the last proven recovery point. Agree the exact retention/expiry with #320/#321. |
| Recovery time | Aim for same-day diagnosis and recovery decision, then validate the candidate before reopening access. Real RTO is unknown until a restore of representative size and managed services is timed. |

Native database protection and local copies are distinct. A migration-sized
`pg_dump` alone is not a full disaster-recovery backup. A complete recovery
record also needs project configuration, Auth, background jobs and actual
Storage bytes.

## Approved-copy checklist (operator only)

**Do not run against production without the owner's scoped authorization.**
The following is preparation for a deliberate local copy, not a script that
connects automatically. Use an existing Windows volume with encryption at
rest and access restricted to the owner; do not create an unencrypted staging
area. Confirm the encryption/access policy privately before copying. Keep
one independent encrypted copy on an already available protected medium if
possible; the same laptop alone cannot protect against laptop loss. Do not
put backup files, object identifiers, passwords, manifests or real restore
logs in Git, ChatGPT, CI, or a synchronized personal folder.

1. Independently confirm the source project, PostgreSQL version, expected
   role and connection target in its official dashboard, and the receiving
   path. Use the existing native PostgreSQL client of compatible version.
   Database-wide `pg_dump` needs adequate read privileges; do not weaken RLS
   or hand a broad source credential to the application. For native provider
   configuration/backup operations use the existing authorized operator
   role. One authenticated household cannot capture unrelated households'
   Storage data. Do not create a new broad S3 or service-role key solely for
   this runbook.
2. Arrange an approved, time-bounded quiescent window (including browser
   outboxes, other household clients, background workflows and attachments).
   If a way to ensure no writers is not available, mark the copy incomplete /
   not a consistent point, and resume the app rather than keeping it down.
   Matching snapshots detect some changes but do not prove an atomic
   database + object store snapshot. Keep the provider backup as a separate
   recovery source, not a false promise of atomicity.
3. For an independently approved export, the [native pg_dump](https://www.postgresql.org/docs/current/app-pgdump.html)
   archive can be taken from Windows without Docker. Set the verified
   `PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE`, and the official project's
   `PGSSLROOTCERT` in the operator shell; use `PGSSLMODE=verify-full`. If using
   a shared pooler, check the project-specific username as well as host and
   certificate. Let the client prompt for the password; no password in a
   URI, a command line, shell transcript, source code, environment variable,
   or log. Select a **new, empty** protected directory outside the clone
   and run from the checked-out repo. Capture and preserve object metadata
   privately before and after the database and Storage copies.
4. Illustrative PowerShell for the read-only database part (only after the
   above authorization and checks; define `$bundle` as the new protected
   directory, and use the explicitly installed compatible binaries):

   ```powershell
   $env:PGSSLMODE = 'verify-full'
   if (-not (Test-Path -LiteralPath $env:PGSSLROOTCERT -PathType Leaf)) {
       throw 'Official project root certificate is required'
   }
   if (@(Get-ChildItem -LiteralPath $bundle -Force).Count -ne 0) {
       throw 'Choose a new, empty protected directory'
   }
   New-Item -ItemType Directory -Path (Join-Path $bundle 'household-files') | Out-Null
   & psql.exe -X -qAt --password -v ON_ERROR_STOP=1 -f scripts/backup-source-inventory.sql -o (Join-Path $bundle 'source-before.json')
   if ($LASTEXITCODE -ne 0) { throw 'Source inventory failed; stop' }
   & pg_dump.exe --password --format=custom --file (Join-Path $bundle 'database.dump')
   if ($LASTEXITCODE -ne 0) { throw 'Database export failed; stop' }
   ```

   Use the [official Supabase Storage download procedures](https://supabase.com/docs/guides/storage/management/download-objects)
   to copy every object in the private `household-files` bucket using the
   authorized source operator. For a small number of objects the Dashboard
   is sufficient; a recursive native CLI copy can be considered later,
   only with an explicitly verified link and supported command version.
   Preserve exact paths relative to the bucket beneath `$bundle/household-files`.
   No flattening/guessing names, download links or raw content in logs. The
   expected source list is in the protected JSON inventory. Do not use
   direct writes to the Storage metadata table, perform an S3 destructive
   sync, or confuse metadata rows with file content. If there are unknown
   buckets, object-name collisions, missing source sizes or missing
   objects, stop and investigate rather than omit them. Native file copy
   may use egress quota; monitor provider usage before larger exports.

   ```powershell
   & psql.exe -X -qAt --password -v ON_ERROR_STOP=1 -f scripts/backup-source-inventory.sql -o (Join-Path $bundle 'source-after.json')
   if ($LASTEXITCODE -ne 0) { throw 'Final source inventory failed; stop' }
   node scripts/backup-bundle.mjs seal $bundle
   if ($LASTEXITCODE -ne 0) { throw 'Incomplete bundle; retain last successful copy' }
   node scripts/backup-bundle.mjs verify $bundle
   if ($LASTEXITCODE -ne 0) { throw 'Integrity check failed; retain last successful copy' }
   ```

   If `pg_restore` is not on PATH, give its full installed executable
   location as the last CLI argument. The offline tool checks the TOC
   includes core table data (not schema-only), source inventory matches,
   exact paths and byte counts, and records SHA-256 for the dump, inventories
   and object bytes. It refuses to overwrite a seal or accept links,
   nonportable/duplicate names, extra/missing files or incomplete metadata.
   Exit nonzero, redacted failure and no successful re-seal means the copy
   must not replace the previous recovery point. A seal is a local integrity
   record, not proof of encryption, cryptographic authenticity against a
   malicious operator, source freshness, full archive contents, or an actual
   recoverable hosted system.
5. Close the approved pause even on failure. Record privately source project
   and data region, timestamp, type/version of PostgreSQL client and
   backup, aggregate counts/size, seal verification status, operator,
   scope and quiescence limitations. Keep project URL/host identifiers,
   settings and config secrets separately protected. NEVER post raw
   backup inventories. Verify the archive by restoring offline to a
   separate approved environment before relying on it. Supabase-managed
   databases include platform-owned schemas and objects; a plain pg_dump
   must not be blindly loaded into a live hosted database.
6. Keep the prior verified encrypted copy until the new candidate passes the
   agreed recovery test and retention review. Rotation is deliberate, not
   an automatic recursive delete. If the owner later authorizes a Windows
   schedule on an available encrypted destination, a nonzero verifier exit
   can be consumed locally by Task Scheduler / an agreed notification
   mechanism. No new task, credentials or mail subscription are configured
   here. A full unattended Storage export still needs an authorized
   protected credential and an always-available destination.

## Restore triage and release gates

Never restore over production by default. Contain the incident first:
freeze deployment and prevent writes/side effects for the affected scope
according to an approved incident plan; preserve current data and backups.
Identify the last known-good timestamp (provider DB and independent object
bytes may not correspond). Decide whether a targeted, reviewed correction
can recover the affected data without replacing the whole database.

- Before restoring anywhere, recheck explicit destination, cost, data-region
  and privacy scope. Provider in-place restore takes the target offline and
  discards changes made after the selected point. A [restore to a new project](https://supabase.com/docs/guides/platform/clone-project)
  copies the database including Auth data, but does not restore Storage bytes
  or all settings (Auth configuration/API keys, Realtime and integrations).
  Critically, a binary clone may immediately run copied `pg_cron`, `pg_net`
  or wrappers before an operator can disable them. Squiroo has restock jobs:
  **do not create a real clone as a mere test**. For a restore where external
  jobs must be reviewed before running, use the [supported logical migration
  procedure](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)
  after specific approval and confirm its caveats, including custom role
  credentials, `auth`/`storage` changes, migration history, Vault and encryption
  keys. Do not export/recreate secrets here.
- The provider's database backup is not the independent Storage byte copy.
  Restore objects via an authorized Storage API/CLI migration procedure with
  the correct private bucket settings. Validate names, byte lengths and
  hashes by reading back the restored object data, not merely metadata.
  Do not expose attachments publicly or use direct SQL changes to manufacture
  metadata. Keep restored systems disconnected from live clients, SMTP,
  webhook, push and background job endpoints until reviewed.
- Verify versions and actual schema, RLS/function grants, both tables and
  relevant domains including v2 catalog/recipes/stock/purchases, household
  ownership and member scope, Auth-related data, private bucket and object
  bytes, and isolation/cross-household denials. Verify login using agreed
  fictitious test users in a separate environment, not real passwords.
- A restore can resurrect a deleted account, membership, notification,
  attachment or a formerly valid session. Before exposing any real restored
  system, apply reviewed post-backup deletions/retention exceptions,
  membership/session cutoffs (#321/#322), disable stale notifications and
  prevent outbox replay from expired client state. Verify with current
  permission rules; any old tokens/links not covered by verification remain
  a release blocker. New login, fresh sync, and current access controls
  must be tested before reopening.
- Record elapsed rehearsal time and failures; no live cutover until owner
  approves a verified restore candidate and a rollback plan. Retry in a
  fresh isolated destination after an error, not by using `--clean`, broad
  grants, or ignoring failed statements on an existing real system.

## Native synthetic rehearsal

Run only in a freshly initialized, disposable PostgreSQL cluster on
loopback (not an existing PostgreSQL server nor any Supabase project).
The scripts with names **fictional** are deliberately incompatible with the
production workflow. They exercise the historical Squiroo schema's core
tables/FKs/RLS plus minimal Auth and Storage stand-ins. They are **not**
the complete hosted v2 stack or Supabase Auth/Storage service simulation.

1. Choose an unused local port; create an empty data directory with native
   `initdb`, using a new local cluster dedicated to this rehearsal. Start
   it via `pg_ctl` or `postgres`, listening strictly on 127.0.0.1. On
   Windows, use binaries from the compatible PostgreSQL installation.
   Review the process, data directory and port before every command. No
   cloud credentials; remove any source-project PostgreSQL environment
   variables. Use `-h 127.0.0.1`, the chosen port, and your newly initialized
   cluster's local administrator in every call. Never reuse an existing
   application database. A local authentication configuration intended
   only for these disposable fictional fixtures must never be exposed
   to other hosts.
2. Create databases `squiroo_backup_fictional_source` and
   `squiroo_backup_fictional_restore` in that cluster. Run
   `scripts/backup-rehearsal-fixture.sql` on the source with
   `psql -X -v ON_ERROR_STOP=1 -f ...`. It refuses the wrong name,
   non-loopback connection or an existing app/auth/storage schema and
   imports the actual historical baseline.
3. Create a new local `bundle` directory and the bucket tree. Run the
   inventory query from above on the fictional source with
   `psql -X -qAt -v ON_ERROR_STOP=1 -f scripts/backup-source-inventory.sql -o ...`.
   Run `pg_dump --format=custom --file=... squiroo_backup_fictional_source`
   with the explicit local connection options. Create the separate 13-byte
   object with exact ASCII content `fictional-pdf`; no newline:
   `household-files/00000000-0000-0000-2000-000000000001/recipes/document.pdf`.
   For PowerShell, `[IO.File]::WriteAllText($objectPath, 'fictional-pdf', [Text.Encoding]::ASCII)`.
   Capture final source inventory and seal/verify the bundle.
4. Restore the archive into the empty fictional restore database only:
   `pg_restore --exit-on-error --single-transaction --dbname=squiroo_backup_fictional_restore ...`
   with the explicit local connection parameters. Do not use `--clean` or
   ignore any failed statement. The two fictional databases share
   disposable cluster-level roles; a different cluster needs those roles
   set up explicitly. Run `scripts/backup-rehearsal-verify.sql` on the
   fictional restore and require success. Copy the object byte file to a
   separate isolated object directory and compare its SHA-256 with the
   sealed bytes; change a same-length test copy and require validation to
   fail. Then stop the new cluster and remove **only** the temporary
   fictional rehearsal directories.
5. Record status and scope (not real credentials or paths). A complete
   managed-system rehearsal remains a separate requirement; this proves
   local archive recovery and local byte handling, not hosted Storage API
   access or Auth login.

2027-01-02: local PostgreSQL 17.12 rehearsal executed on loopback with two
new fictional databases. Real custom archive and both captured inventories
passed seal/verify; separate database restore passed core Auth-related
rows, household membership, recipe/object linkage, owner versus outsider
RLS; the separate 13-byte object copy matched and a same-length changed
object was rejected. Temporary cluster and fixture files were removed.
18 focused tests exercise the offline integrity gate and redacted errors.

## Failure notification and maintenance

- Check native database backup status daily: last success date/type and
  available retention window. Alert an authorized operator if a success is
  older than 36 hours, the expected window is incomplete, the project is
  restricted or the plan changes. Avoid alert payloads with records,
  object paths or secrets.
- Verify an encrypted local bundle before planned risky changes and after
  each copy; stale bundle (proposed more than eight days), nonzero exit,
  unmatched file, missing inventory, unreadable archive, insufficient
  space or failed restore must block use of the candidate. Keep the last
  successful bundle; review causes and retry only with a fresh directory.
- Review recovery and rotation once per month during beta and after
  significant Auth, membership, storage or migration changes. Test the
  actual agreed local alert destination using fictional failure signals;
  the script's nonzero exit has been tested, but alert delivery and the
  actual backup schedule are **not activated or verified**.
- If the account downgrades or provider quotas change, review native
  retention and the whole backup plan first; do not assume Pro protection
  persists. A provider-only recovery point is insufficient for deleted
  attachments.

Still required for #324: verify actual native backup history and plan in
an authorized read-only check, agree encrypted independent destination
and rotation, confirm a quiescence/Storage copy process, authorize any
recurring local task/alerts, and perform a representative full synthetic
hosted recovery test only if safe isolation is available. The local
verifier and historical baseline rehearsal do not close this ticket alone.
