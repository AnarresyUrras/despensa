# Supabase schema and migrations

## Current installation

See [Auth email setup and rollout (#163)](EMAIL-02.md) for the separate account-email SMTP and template configuration.
**Do not run the baseline or the legacy SQL files against an existing project.** DB-01 records the original schema; later migrations were deployed selectively and separately. See the [current database operating boundary](../docs/DATABASE.md) and [project baseline](../docs/PROJECT_BASELINE.md). Check installed prerequisites and approved deployment history rather than inferring them from filenames or assuming all main migrations have been applied.

The feature procedures below retain their own implementation and deployment context. An old “pending” line is not a live deployment status.

The original `schema.sql`, `household_items.sql` and `update_kinds.sql` are retained as historical references. New installations should use `migrations/20261208_baseline.sql` instead of running these three scripts.

## New installation (optional)

Only use a separate, empty Supabase project for setup or testing. This baseline assumes Supabase-managed Auth, Storage, API roles, the `extensions` schema and the `supabase_realtime` publication already exist. It creates application tables and policies in one transaction, and refuses to run if any of the four application tables already exist. The original DB-01 document did not claim a fresh hosted installation. Use a disposable project and validate its full intended upgrade sequence before relying on it. The baseline alone is not the current feature schema.

1. Review the baseline and confirm the target is an empty test project.
2. Apply the baseline in that project's SQL Editor as the database administrator. Stop on any error; do not bypass the guard.
3. In Storage, create the private bucket `household-files` with a maximum file size of 5 MiB (5,242,880 bytes) and allowed MIME types `image/jpeg`, `image/png`, `image/webp`, `application/pdf`. Use the Dashboard or Storage API, not direct writes to Storage metadata tables. The baseline creates the four object policies.
4. Configure the application with the test project's URL and public client key; keep production credentials separate.
5. Create fictional users and households through the application. Verify household creation, joining, inventory changes, synchronization and file attachments before using any new installation.

The baseline preserves the inspected application schema and row policies while explicitly limiting privileges for fresh installations. It is not a byte-for-byte dump of production grants or managed Supabase schemas. Full privilege, RPC and cross-household verification belongs to SEC-04.

## Versioned migrations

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

## PET-01 (#32): Daily consumption and restock processing

Apply `migrations/20261214_zzzzzzzz_pet_consumption_daily_job.sql` after the
preceding PET-01 migrations. This installs a private database function and an
administrator-only run history; it does not activate a schedule. Run
`tests/pet_consumption_daily_job.sql` on an isolated test project with a
fictional Auth user and no preexisting consumption rules. The regression
script refuses a populated rule table and rolls back all fixtures.

The job uses the Berlin calendar date, processes every household with rules
and current members, and reuses the atomic consumption/restock primitive.
Paused rules advance without consuming stock. A failed household rolls back
as a unit; another invocation catches up missed occurrences. A transaction
advisory lock prevents overlapping scheduler runs. Household locks are taken
in stable order with a short lock timeout; successful locks remain held until
the job commits. This is an MVP for a small number of households, not a
large-scale batch worker. If run duration grows, partition work into bounded
transactions before increasing timeouts.

After validation and explicit authorization, enable Supabase Cron in the
Dashboard and execute `operations/enable_pet_consumption_cron.sql` as the
migration owner (normally `postgres`). It installs one named job at 00:15
UTC daily (01:15 CET / 02:15 CEST under the default Cron timezone). Verify
`current_setting('cron.timezone',true)` and adjust the schedule if needed.
No external HTTP endpoint, service key, email or paid provider is involved.
The scheduled query has an eight-minute statement timeout; a timeout aborts
the whole invocation and the next run catches up.

Inspect both scheduler history and the private application audit:

```sql
SELECT jobid,jobname,schedule,active,username FROM cron.job
WHERE jobname='pet-consumption-daily';
SELECT status,start_time,end_time,return_message FROM cron.job_run_details
WHERE jobid=(SELECT jobid FROM cron.job WHERE jobname='pet-consumption-daily')
ORDER BY start_time DESC LIMIT 10;
SELECT * FROM public.inventory_consumption_daily_runs
ORDER BY started_at DESC LIMIT 10;
```

A successful pg_cron SQL status alone does not mean all households succeeded:
inspect `failed_households`, `deferred_households` and `error_states`. Audit
records contain counts and SQLSTATEs, not household identifiers or product
content, and expire after 90 days on successful invocations. Investigate
errors before retrying. In the isolated test project, a manual invocation
`SELECT public.run_daily_inventory_consumption();` or a temporary schedule
can prove execution with all clients closed. Repeat the invocation and verify
that no extra consumption movements or alert episodes appear. For an overlap
check, hold `SELECT pg_advisory_xact_lock(732014,32);` in an open transaction
in one test session and invoke the function in a second session; it must
return `already_running`. Roll back the first session. Restore the daily
schedule after smoke testing. No actual concurrency run is implied by the
transactional regression script.

To stop future executions, run `SELECT cron.unschedule('pet-consumption-daily');`
under the same administrator, and verify the job is absent. This does not undo
committed consumption. Never run manual global processing or activate the
schedule in production without explicit deployment authorization. Verify the
live schedule and audit separately after deployment. Email delivery remains
separate work.

### Catch-up before replenishment

The existing stock guard rejects a replenishment when the consumption cursor
is behind the server date. The legacy coordinator and durable inventory
outbox recognize only the explicit PET-01 `40001` guard messages. They call
`reconcile_inventory_consumption` for the same household, then retry the
original immutable RPC request once with its original operation UUID. The
catch-up is a separate, idempotent transaction and may settle other rules in
the same household. No historical consumption is charged against newly
purchased stock. Normal requests, unrelated serialization failures and
ambiguous transport outcomes do not trigger this extra RPC. A scope change
stops follow-up calls. The original compare-and-set checks remain in force;
if catch-up changes an expected quantity, review the refreshed inventory and
create a new request rather than rewriting the old one. Catch-up may remain
committed even if the purchase is subsequently rejected. The normal Realtime
and reconnect paths synchronize those separate stock and movement changes.

Run `tests/pet_consumption_replenishment.sql` on an isolated test project to
verify the existing database guard and idempotent catch-up. The client
regression tests are in `tests/unit/consumption-reconciliation.test.js`.
Before release, exercise a linked shopping purchase and barcode refill with
due consumption, an ambiguous network failure, and a conflicting absolute
edit; verify the stock, movement history and outbox state on both devices.

## PET-01 (#32): Restock email consent and delivery reservations

Apply `migrations/20261214_zzzzzzzzz_pet_restock_email.sql` after the daily
consumption migration. It installs per-member, per-household email consent
(default off) and a private delivery ledger. Users can change their own
preference in Einstellungen. The RPC derives the member from `auth.uid()`;
only a confirmed Auth email can opt in. No address is returned to the browser.
Removing a membership removes its consent. No external provider is contacted
by this migration, and existing Cron remains unchanged.

Only the server-side service role can list candidate member/household IDs,
reserve a digest and acknowledge its outcome. Reservation checks today's
active episode, current stock, rule, membership, verified address and opt-in
again, under database locks. Each episode/member pair can be reserved only
once, even if a member leaves and rejoins. Each digest includes a bounded
list of products and remaining calendar days (null if outside the supported
date range). The address is obtained from Auth, never accepted as input.
Do not log the reservation response or email address.

The future sender must commit the reservation before making an external
request, recheck consent and eligibility immediately before delivery, and
never send a reservation twice. Opt-outs after a send has already begun cannot
recall a message. `finish_restock_email` records `sent`, `rejected` or
`uncertain`; a crashed worker may leave `reserved` rows. All of these suppress
automatic resends for the same episode. Provider quota, rejection, ambiguous
responses and orphaned reservations require explicit recovery procedures;
no automatic reservation reset is implemented. No provider secret, mail
endpoint or sender schedule is installed in this phase.

Run `tests/pet_restock_email.sql` only in an isolated Supabase test project
with the prior PET-01 migrations. It creates fictional Auth users and stock
inside a rolled-back transaction. It does not send emails. Also run the
`restock-email-preferences` and `restock-email-settings` Vitest suites. The
sender adapter, secure relay configuration, quota handling and controlled
mail smoke test remain required before production acceptance.

## PET-01 (#32): Email worker and Gmail relay

For the Resend migration and rollback, follow [EMAIL-01](EMAIL-01.md). The following instructions cover legacy relay mode only.

The daily database job remains unchanged. A dedicated Gmail account runs a
standalone Apps Script time-driven trigger once per day. It pulls a single
reserved digest at a time from the `restock-email` Edge Function and sends via
`MailApp`, up to ten digests per run. It checks the remaining recipient quota
before each reservation. No Apps Script web app, paid domain, `pg_net` or
Supabase service-role key in Google is required. The database continues to
resolve all recipients from verified Auth accounts and current household
consent; the worker accepts no arbitrary recipient, subject or message.

### Isolated test deployment (no production activation)

1. Apply the prior PET-01 migrations, including email preferences. Run
   `tests/pet_restock_email.sql` with fictional rolled-back fixtures. Verify the
   daily consumption job and its administrative audit. Run
   `npx vitest run tests/unit/restock-email-worker.test.js`.
2. In the **test** project's Edge Function secrets, set `RESTOCK_WORKER_TOKEN`
   to a unique cryptographically random 32-byte value encoded as 64 lowercase
   hex digits, and `RESTOCK_APP_URL` to the trusted HTTPS application URL.
   Never put these credentials in source, shell history, screenshots, browser
   variables or chat. The hosted function receives `SUPABASE_URL` and
   `SUPABASE_SERVICE_ROLE_KEY` from its environment. Do not copy the latter
   into Google. The dedicated token authorizes this entire delivery worker;
   treat it as a secret and rotate it if compromised.
3. With the Supabase CLI authenticated and the **test** project reference
   explicitly selected, deploy only the worker:

   ```sh
   supabase functions deploy restock-email --project-ref <TEST_PROJECT_REF> --no-verify-jwt
   ```

   The platform JWT check is disabled intentionally for this service-to-service
   endpoint; the handler rejects every request without its dedicated token.
   Do not deploy other functions with this option. An unauthenticated POST
   must return 401 and make no database calls. A valid health request does not
   reserve anything or contact MailApp; it proves endpoint authentication and
   configuration, not successful delivery.
4. Open https://script.google.com/ using a dedicated Gmail account, create a
   standalone project, and copy `operations/restock-email-relay/Code.gs` into
   its script editor. In Project Settings enable the manifest display and copy
   `operations/restock-email-relay/appsscript.json` into the manifest. The
   project needs only external-request and send-mail scopes. Do not deploy it
   as a web app or share editing access. Add Script Properties:
   `RESTOCK_WORKER_URL` =
   `https://<TEST_PROJECT_REF>.supabase.co/functions/v1/restock-email`, and
   `RESTOCK_WORKER_TOKEN` = the same dedicated token. Save the project. Execute
   `checkRestockEmailConnection` and authorize the two scopes. Expect
   `Restock email connection ready`. No mail is sent by this check.
5. For a controlled real-mail smoke test use an isolated test household with
   a verified account you control, opt in in Einstellungen, and create a
   genuine test restock episode using the normal processing workflow. Make
   sure no other real recipients are opted in to this project. Execute
   `deliverRestockEmails` manually once. Verify the inbox, German content,
   quantities, link and delivery ledger. Execute it again; the same episode
   must not produce another email. Repeat with opt-out and a replenished
   episode. Automated tests must never send mail or use real recipients.
6. Only after the smoke test, add **one** time-driven daily trigger for
   `deliverRestockEmails` through the Apps Script Triggers interface, between
   07:00 and 08:00 Europe/Berlin, after the daily consumption job. Replace
   any existing hourly trigger rather than running both. New episodes after
   the daily email may wait until the following successful evaluation. Verify a
   scheduled execution and inspect the ledger. Trigger times are approximate;
   this is not immediate mail delivery. The worker considers episodes evaluated
   on the current Berlin calendar date, so the existing daily consumption
   process must succeed. Do not activate production until explicitly authorized.
   Use separate Apps Script projects and tokens for test and production.

### Branded HTML email

The worker renders a German HTML digest with a card per product and retains
its plain-text body. `template.mjs` mirrors the light-theme design tokens
from `src/styles/design-tokens.css`. Manrope and DM Sans are preferred when
available locally in the mail client, with system/Arial fallbacks. There are
no externally loaded fonts or scripts. The existing public `icon-192.png`
app icon is referenced at the origin of `RESTOCK_APP_URL`; Vite copies this
asset from `public/` during the normal web deployment. Confirm that the URL
returns the PNG without authentication. The relay fetches the fixed public
brand asset at `https://despensa-teal.vercel.app/icon-192.png` once per run
when needed, validates the PNG, and replaces the template image with a CID
reference using MailApp `inlineImages`. No worker credentials are sent to
Vercel. If the logo is unavailable, the relay sends the HTML without it.
The header remains readable when images are disabled. Keep this public
brand asset stable; no additional logo upload is needed.

The relay passes `htmlBody` to MailApp when present. Oversized HTML digests
(over 80,000 UTF-8 bytes) use the complete plain-text digest instead. No
reservation, recipient, consent, quota or retry semantics change. The new
relay also works with a previous worker that provides only `body`.

When upgrading the test environment, temporarily disable the time-driven
trigger, deploy the updated `restock-email` function, copy the updated
`Code.gs` into the existing Apps Script project and save it. The manifest,
script properties and scopes remain unchanged. Run the health check and
use a new fictional restock episode for the smoke test. Never clear existing
reservations just to resend an email. Check rendering on mobile and desktop,
including images disabled and a second execution without duplicate mail.
Restore one daily trigger after successful verification.

### Quotas, failure semantics and operations

MailApp's consumer-account recipient quota is limited and can change. Check
Google's current quota documentation and `getRemainingDailyQuota()` at runtime;
no paid service is assumed. The daily trigger also uses Apps Script URL Fetch
and runtime quotas. A quota of zero before claim leaves episodes unreserved.
If quota is lost after reservation, the worker records `rejected` and stops.
A MailApp exception is treated as `uncertain`, not proof of non-delivery. A
failed acknowledgement or lost claim response can leave a `reserved` record.
No automatic resends or reclaims are allowed: accepting at most one send
attempt per episode/member trades possible missed messages for deduplication.
A `sent` outcome means MailApp returned normally, not guaranteed inbox delivery.
Consent and eligibility are rechecked transactionally at reservation immediately
before the send; an opt-out or membership change between that commit and provider
acceptance cannot recall an in-flight message. No address or message is written
into the delivery ledger or application logs. The mail provider necessarily
receives the destination and digest, and its own retention rules apply.

Inspect counts as an administrator without exposing recipients:

```sql
SELECT outcome, count(*) FROM public.inventory_restock_email_deliveries
GROUP BY outcome ORDER BY outcome;
SELECT count(*) AS unresolved_reservations
FROM public.inventory_restock_email_deliveries
WHERE outcome='reserved' AND reserved_at < now() - interval '1 hour';
```

Inspect Apps Script execution status and the database daily-run audit separately.
Do not delete or reset delivery rows to fix a failed send: doing so can duplicate
mail. Investigate provider quota, secrets, connectivity and stale reservations;
replenishment and a new shortage naturally create a new episode. Disable the
Apps Script trigger before changing credentials; rotate the token in both
systems and repeat the health check. Removing the trigger stops new sends but
cannot recall a message already in flight. If a candidate repeatedly fails
reservation, inspect its rule and episode; the worker examines at most 50
candidates per claim, and repeated failures can delay other candidates.

Official references:
- https://supabase.com/docs/guides/functions/auth
- https://supabase.com/docs/guides/functions/secrets
- https://developers.google.com/apps-script/reference/mail/mail-app
- https://developers.google.com/apps-script/guides/services/quotas
- https://developers.google.com/apps-script/guides/triggers/installable

## BUG-149 (#149): Cooking destination and compartment selection

### Ordered database deployment

Apply these version-controlled SQL migrations in order, first in a dedicated
test project with the existing freezer-layout and cooking-yield workflows:

1. `migrations/20261216_cooking_freezer_destination.sql`
2. `migrations/20261216_z_cooking_freezer_compartment.sql`

Use the established SQL Editor migration process. Both scripts are
transactional and check the installed inventory workflow definition before
extending it. Stop if an unexpected definition is reported; do not overwrite
unrelated workflow changes. No existing household records are rewritten.

The first migration introduces the layout-addressed cooking RPCs and the
second adds compartment-addressed RPCs:
`complete_cooking_with_compartment` and `recook_meal_with_compartment`.
Both accept the household, operation ID and payload. The compartment RPCs
require stable layout and compartment IDs and validate the selected
household's current configuration. The result echoes the validated
destination IDs. Existing RPCs remain available for older clients.
The deferred `freezer_initial_freezing_unique` constraint trigger enforces
the optional, independent initial-freezing preference.

### Test verification

Run the following scripts only in an isolated test project after both
migrations have been applied:

- `tests/cooking_freezer_destination.sql`
- `tests/cooking_freezer_compartment.sql`

They use fictional rollback-only fixtures. Coverage includes legacy RPC
compatibility, layout and compartment membership, invalid and cross-household
destinations, atomic stock/portion/plan changes, retry receipts, independent
preferences, and cooking with ingredients absent from inventory. Never run
fixture tests against production.

### Production verification and recovery

Obtain explicit deployment authorization, verify a current backup and
confirm that the installed workflow includes all prior cooking-yield and
freezer-integrity migrations. Apply both scripts in order before enabling the
updated frontend. The frontend calls new RPCs when a structured compartment
is selected, so deploying it first would cause completion to fail rather
than silently storing portions in an incorrect location.

Read-only verification after migration:

```sql
SELECT
  to_regprocedure('public.complete_cooking_with_destination(uuid,uuid,jsonb)') IS NOT NULL AS cooking_destination,
  to_regprocedure('public.recook_meal_with_destination(uuid,uuid,jsonb)') IS NOT NULL AS recook_destination,
  to_regprocedure('public.complete_cooking_with_compartment(uuid,uuid,jsonb)') IS NOT NULL AS cooking_compartment,
  to_regprocedure('public.recook_meal_with_compartment(uuid,uuid,jsonb)') IS NOT NULL AS recook_compartment,
  EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.household_items'::regclass
      AND tgname = 'freezer_initial_freezing_unique'
      AND NOT tgisinternal
  ) AS initial_freezing_constraint;
```

All five fields must be true. Verify frontend deployment and the completion
flow with a controlled authorized smoke test; do not create or alter real
household inventory merely to exercise a destructive test.
If frontend rollback is required, retain the additive database changes and
restore the previous compatible frontend. Investigate any database failure
before attempting further changes; do not remove destination metadata or
replay an operation with a fresh ID to recover from an uncertain receipt.

## Pantry location rename (#208)

Apply `migrations/20270104_pantry_location_rename.sql` before deploying the
frontend that calls `rename_pantry_location` (v1) or
`rename_normalized_pantry_location` (v2). This additive migration creates
functions only; it does not change tables, migrate household data, or relax
the v2 write guards. Obtain explicit deployment authorization and verify
the current backup and preceding storage migrations first.

Run `tests/pantry_location_rename.sql` against a disposable test database
with the preceding migrations installed and at least two fictional auth
users. The test rolls back all fixtures. It covers v1 label references,
v2 identity and associations, membership, grants, duplicate and reserved
names, stale requests, retry receipts, and the general v2 write guard.
Do not run fixture tests in production.

Verify installation read-only:

```sql
SELECT
  to_regprocedure('public.rename_pantry_location(uuid,uuid,jsonb)') IS NOT NULL AS legacy_rename,
  to_regprocedure('public.rename_normalized_pantry_location(uuid,uuid,jsonb)') IS NOT NULL AS normalized_rename;
```

Both fields must be true. Verify rename and synchronized reads in an isolated
test household before rollout. If rollback is needed, restore the compatible
frontend and retain the additive RPCs and the saved location identities.
