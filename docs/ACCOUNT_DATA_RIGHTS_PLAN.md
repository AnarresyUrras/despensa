# Account data access, export and closure — BETA-02 (#321)

**Status:** implementation plan, not an enabled account-deletion or export
feature, and not a published legal notice. Source baseline: main
`55dc9557e6e54f99a32f8e1f1d983ba8dcc6f58e`. No household, account,
Storage object, support email, provider setting or production data was
accessed or changed for this plan. #322 (household membership and session
cutover) is a prerequisite for enabling either account closure or privileged
exports. This plan deliberately separates design, implementation, synthetic
validation and production approval.

## Define the requests

The privacy contact and documented support process must support requests
for access, correction, export and erasure even if an account cannot sign
in. Legal review of the procedure and retention schedule is still required.
The reference is [GDPR Arts. 12, 15, 16, 17 and 20](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng);
this is a technical design, not an assessment of an individual legal claim.

- **Access:** show the signed-in person's own account details, roles,
  preferences and applicable personal processing records, with a mechanism
  to request information not exposed in the in-app view (providers, support,
  retained records). Account access is not unrestricted administrator audit
  access.
- **Correction:** use existing account, recipe, inventory and preference
  editing paths where suitable. Changes to a shared fact (e.g. invoice
  quantity) are not automatic erasure of another member's history. A user
  may report incorrect personal data separately.
- **Export:** two clearly described choices: own account data; a selected
  accessible household's working data. A household member's ability to see
  records in the app does not automatically make every field appropriate
  for a portable or personal-data export. Select and minimize shared fields;
  refer contested or sensitive requests for operator review. Export must not
  automatically include an entire household when the person asks for their
  own account data.
- **Closure:** distinguish leaving one household (keep account), closing an
  account (all memberships), and deleting a sole-member household (separate
  irreversible decision). Never default a request to delete an owned shared
  household. Avoid collecting identity documents or other extra sensitive
  information when a fresh authenticated session is sufficient; alternative
  identity verification for support requests must be proportionate.

The operator acknowledges requests, records the request type, verified
identity/scope, status, due date and outcome, and keeps only needed
case metadata. Reply securely, do not send exports or private household
content in ordinary email, and do not request passwords, reset codes, or
session tokens. A request to correct or access data must not accidentally
initiate account closure. Specific deadlines, exceptions, support access,
and retention rules need approval in #320 before publication.

## Source inventory and data disposition

The following is a source inventory, not proof of permissions or retention
in any deployed database. A read-only effective-schema and provider audit
is required before implementation is released.

| Source | Proposed personal export | Shared/export and closure treatment |
| --- | --- | --- |
| Auth user, identities, sessions | Own user ID, email, account dates, verified state and supported profile fields | Never export password hashes, OTPs, refresh/access tokens, raw identity secrets, MFA secrets or other users' accounts. Verify current session in Auth; manage deletion through Auth Admin only after all prerequisites pass. |
| [households, household_members](../supabase/migrations/20261208_baseline.sql#L26) | Own membership roles, join dates and household identity/name | Omit other members' emails, auth IDs and invitation codes; separate current household selection. **The owner FK `households.created_by` cascades on Auth deletion.** Transfer shared ownership and verify the FK first; a sole household is not erased without a specific confirmed decision. |
| [household_data, household_items](../supabase/migrations/20261208_baseline.sql#L48) | Own attributable or personal content, subject to review where mixed | V1 and V2 differ; shareable stock, recipes, purchases, plans, shopping, categories, kitchen/freezer and movements can be preserved for remaining members. Use allowlisted serializers for record kinds; exclude invite codes, internal transport data, third-party identifiers, incidental personal receipt/PDF content as appropriate. Do not copy raw legacy household JSON without field review. |
| [inventory_operations](../supabase/migrations/20261209_atomic_inventory.sql#L6) | Relevant actor/date/action information, minimized and reviewed | Requests/results contain mixed household data; no bulk raw request, result, idempotency ledger or internal operation ID export. Actor UUID is not an Auth FK and may remain after deletion. Retain the minimal non-replayable idempotency protection while applying an approved attribution/pseudonymization policy; do not blindly delete receipts or reassign actor to another member. |
| [notification_preferences and personal state](../supabase/migrations/20270131_073_notification_center.sql#L4) | Own preference settings and personal notification statuses | Both derive from own membership and cascade when membership leaves. Other members' settings remain unchanged. No export of others' personal state. |
| [restock preferences and deliveries](../supabase/migrations/20261214_zzzzzzzzz_pet_restock_email.sql#L5) | Own enabled setting and relevant delivery timestamps/outcome | Preferences cascade with membership; delivery rows cascade with Auth user. Server candidate/reservation routines never expose another user's information. Do not export reservation secrets or provider internals; stop future deliveries to the closing account. |
| [consumption rules](../supabase/migrations/20261214_z_pet_consumption_rules.sql#L5), [food budget](../supabase/migrations/20270201_food_budget.sql#L6), [catalog offers](../supabase/migrations/20270126_normalized_catalog_offers.sql#L5), [expense voids](../supabase/migrations/20270127_void_normalized_expense.sql#L5), [recommendations](../supabase/migrations/20270205_normalized_shopping_recommendations.sql#L5), [promotions](../supabase/migrations/20270212_active_promotions.sql#L4) | Include only personal-attributable fields if appropriate | Shared settings and derived purchase history are household scope, not solely the account's data. Preserve for other members; avoid exporting internal heuristics, unnecessary links or operational identifiers. |
| [storage contract](../supabase/migrations/20261217_storage_contract_gate.sql#L11), [migration journal](../supabase/migrations/20261218_z_storage_migration_journal.sql#L5), transaction markers and daily runs | Relevant information through operator review only | Internal safety state, not a general download. Journals can contain mixed data. Determine actual retention and safely retire expired entries without compromising rollback or replay protections. |
| Private `household-files` Storage and recipe photo/PDF references | Requested eligible attachments, with explicit media scope | Inspect object ownership and references using authorized metadata first. Preserve shared attachments when closing an account; don't assume an object's owner is its only entitled reader. Verify actual Storage operation and file permissions. No signed link export, raw bucket listing or unrelated object names. |
| Browser-only drafts, cache, outbox, cooking timers, local settings, flyer format profiles | Optional local export of the requesting browser's own current drafts and settings | Cloud export cannot guarantee data held only on another device. Identify pending local work before closure; offer explicit download or cancellation. Clear the current browser's account/membership-scoped state after successful closure. Never claim remote wipe or silently discard quarantined pending operations. |
| Support mailbox, provider Auth/mail and delivery logs, technical logs, backups | Separate verified request path if relevant | Do not expose service-level logs to clients; scope operator searches to the verified requester and review third-party content. Apply verified provider and backup retention, not invented deadlines. |

Some internal tables contain identifiers needed for correct business
replay, and some movement data is labeled with human-readable actor text.
Review both structured actor IDs and free text/JSON attribution. Historical
shared inventory and cost totals must not be changed merely because an
account closes. Do not infer schemas from a table name or an old test
fixture; verify actual foreign keys, field names, grants and cascades.

## Stage A — safe, read-only export

1. Show an authenticated account's own information and scope selection.
   Require a recent verified Auth session for downloads. Never accept a
   user ID/email as authorization. Check membership identity under #322,
   including old session after rejoin; a fresh sign-in is a real new Auth
   session, not a client timestamp or refresh.
2. Personal scope and one selected household scope are different
   server-validated requests. Use versioned, explicitly enumerated field
   serializers. Any unknown row kind or unreviewed data field is either
   excluded with an honest explanation or blocks export. Do not serialize
   select-star records, client-supplied policy names, or an arbitrary filter
   through a privileged endpoint.
3. Produce machine-readable UTF-8 JSON with a manifest: schema version,
   generation UTC, selected scope, relevant units/currencies, counts,
   attachment availability and omissions. ZIP may contain JSON and
   separately requested authorized attachments; preserve file types,
   use sanitized deterministic names, bounded size/count, no path
   traversal, never include a signed URL as a file replacement. A
   temporary export store is not needed for small complete streamed exports;
   if a large job requires one, keep it private, short-lived, validated
   on each download and explicitly approved. No new paid service.
4. A stable snapshot of database rows should be formed in a bounded
   transaction; for larger exports verify pages, membership and snapshot
   revision so mixed versions or a revoked member cannot continue silently.
   Stop on loss of session/membership, retry from a new consistent
   snapshot, and do not publish partial content as a complete export.
   Storage is a separate system; only fetch authorized referenced objects
   with bounded concurrency, recheck scope, and record a missing or changed
   file rather than falsely claim a consistent full snapshot.
5. The download remains under the user's control once received. Warn about
   third-party information in household exports and secure handling.
   Do not add exports to public caches, support logs, analytics or mail.
   Old devices' already downloaded content cannot be withdrawn remotely.

A manual operator request workflow remains necessary for account rights
outside the in-app export. The self-service feature is not a certification
of legal compliance or a complete provider/support data inventory.

### Stage A0 — dormant account-profile prototype

The first narrow implementation adds an account-profile JSON download in
Settings. The manifest has schema version 1 and scope
`own_account_profile`: only the authenticated account's ID, email, email
confirmation timestamp and account creation/update dates. It deliberately
omits household data, personal household preferences, attachments, browser-only
data, provider/support records and security secrets. No raw Auth or shared
records are serialized. The browser validates the allowlisted response and
current identity before initiating an explicitly requested download, uses a
non-identifying filename and releases its temporary object URL.

`export_own_account_profile()` accepts no account or household arguments.
It reads only the server-authenticated user's profile, requiring a matching
live `auth.sessions` row created within 15 minutes (not merely a refreshed
JWT). The session must be unexpired and the account non-anonymous. See
[Supabase Auth sessions](https://supabase.com/docs/guides/auth/sessions).
A request that loses the active account or Settings component is not
downloaded. A stale session asks the user to use normal sign-out/sign-in,
rather than adding another password or token handling flow.

**Not enabled:** migration `20270309_account_export.sql` installs the
function with execution revoked from all client API roles; there is no
production grant in this branch. `VITE_ACCOUNT_PROFILE_EXPORT` defaults
to false. A disposable CI fixture tests only synthetic Auth accounts,
temporarily grants execution within the isolated stack and revokes it
before subsequent browser tests. Production activation would require a
separate reviewed grant and explicit UI rollout after #322 and provider
checks; this prototype does not fulfill the broader access/portability
procedure, which still needs membership-specific personal fields,
appropriate household exports and a support request workflow.

## Stage B — closure prerequisites and confirmation

The draft [private operator handling and closure preflight](ACCOUNT_RIGHTS_OPERATOR_RUNBOOK.md)
records the next read-only diagnostic and manual workflow; it does not
activate any account or household export or deletion.

Show a non-mutating checklist scoped to the requesting verified account.
Display household names and the person's role, pending local work, shared
attachment impact, and any required ownership transfer. Do not expose
emails, invite codes, another member's personal state or internal object
metadata. An owner of a household shared with another member must use the
#322 ownership-transfer flow before closure can proceed. Re-check actual
`created_by` reference and live owner/members under locks; UI state alone
is insufficient. Disallow ambiguous or inconsistent ownership.

A sole-member home needs an explicit choice about its data, independent of
the account-closure confirmation. Suggested conservative default: require
a separate deliberate confirmation of permanent household deletion after
offering an export; never delete a shared home. Do not silently leave
unowned hidden records. Final choices about retention and whether to
permit a sole-home deletion are pending review. If the account is a member
of several homes, each must be accounted for. One failed precondition
blocks final account deletion without affecting other people's access.

Require fresh authentication using the existing Auth method, then a short
validity, single-purpose challenge bound to the exact account, the fresh
session, a server-generated scope revision and the intended closure
operation. Treat a password reset, refresh, browser checkbox or spoofable
user metadata alone as insufficient. The challenge cannot authorize a
different action or user; never persist passwords or tokens. Show a final
confirmation with the affected scope and irreversibility. Prior to this
boundary everything is read-only and cancelable.

## Stage C — resumable server-side closure

This is proposed, not implemented. Auth, Postgres and Storage cannot be
committed as a single transaction. Use a private, minimal job/state machine
with server-controlled transitions, stable operation IDs, bounded attempts
and explicit progress. A unique active job per account prevents duplicate
execution; retries reconcile exact state rather than assume success.
No user can exchange a closure challenge for an administrator credential.
Deny new writes/readmissions when an approved closure reaches the
irreversible stage (see #322). Never lock an entire household for the
duration of an external network transfer; protect the exact revision and
references in short database transactions.

1. Revalidate confirmation and current account/household/attachment
   prerequisites with defined locks. If a revision changed, stop for a fresh
   preview before any destructive effect.
2. Ensure shared owner transfer is completed and conserve remaining
   members' memberships, invites, recipes, costs and inventory. Retire the
   closing membership and old invitations in the coordinated #322
   transition, quarantine its pending writes, and revoke account sessions
   at the approved boundary. Avoid making a closing member's stale bearer
   valid just because another device logs in. Require an effective account
   closure boundary even for calls not requiring a membership.
3. Resolve Storage object ownership **before** deleting the Auth user.
   Supabase warns that owned Storage objects can prevent user deletion.
   Use authorized Storage operations, not direct DELETE/UPDATE of
   `storage.objects`. For a retained shared file, a verified server-only
   copy to an unowned/appropriate household object plus safe reference
   switch is a candidate: inventory exact references, compare bytes/hash,
   verify peer access, update references with a revision check, then remove
   the superseded source via Storage API only once no retained reference
   remains. Revalidate object owner state and dangling references using
   metadata. Never use a move and assume it changed ownership; provider move
   semantics depend on versioning. The actual workflow, file permissions,
   versioning and cleanup must be proven in the disposable provider.
   Signed URLs and cached copies already issued require the separate
   #322 drain/cutover decision; do not promise revocation on demand.
4. Retire account-specific notification/preferences, stop future email,
   and apply the reviewed personal-attribution/retention policy. Protect
   original inventory receipts and shared business rows. Don't recreate
   deleted operation bindings to make an old retry look new.
5. After last checks, perform the privileged Auth Admin deletion of the
   exact verified account (not raw SQL against Auth or an arbitrary caller
   ID). Before the call prove no retained household has the account in
   `created_by`, and no required shared file still belongs to it. Do not
   treat deletion as success unless Auth and applicable shared-state
   postconditions pass. Auth hard deletion cascades sessions, but already
   signed access tokens can remain valid until expiry on routes lacking a
   live session check; #322's server boundaries remain essential.
6. Ensure idempotent verification can finish even after the Auth row no
   longer exists. Keep only the minimal approved case receipt and deletion
   tombstone/fingerprint through the relevant recovery horizon (policy
   decision, access restricted); no credentials, original export or
   household snapshot in the job. Retain no unnecessary identifiers.
   A failed or uncertain provider call leaves a recoverable, clearly shown
   pending state; don't send a completed notice before reconciliation.
   A deleted account cannot be assumed able to sign into an in-app status
   page; agree a verified completion communication channel before closure.

A failure before final confirmation causes no writes. After the approved
destructive boundary, distinguish recoverable pending, confirmed deleted,
and manual remediation; don't roll back by recreating an Auth identity or
silently restore a member. For operator-assisted retries, reverify
recorded scope and state, never run blanket deletion. Provider credentials
stay server-side. No public admin deletion endpoint or exposed job table.

## Backups, logs and support

The current actual provider backup schedule and expiry must be verified
and recorded with #324/#325. Database backups do not establish that
attachments are backed up; a restored copy can resurrect an Auth row,
membership, file or notification deleted later. A restore procedure must
keep recovered data isolated from production access until the approved
deletion/tombstone set has been reapplied and verified. Do not restore
deleted identities to the live app by default. Define separate retention
for operational receipts, deletion-case evidence, mail logs, support and
backup copies; keep only what is demonstrably necessary, with owner review
and actual provider expiry. Backup retention is not a reason to perform
irreversible live deletes without a scoped backup/recovery plan.

Relevant official provider references checked 1 Jan 2027:

- [Auth user management](https://supabase.com/docs/guides/auth/managing-user-data)
  and [Auth sessions](https://supabase.com/docs/guides/auth/sessions): owned
  Storage objects and signed JWT lifetime are separate from deleting an
  Auth user/refresh session.
- [Storage ownership](https://supabase.com/docs/guides/storage/security/ownership),
  [copy/move](https://supabase.com/docs/guides/storage/management/copy-move-objects)
  and [Storage schema design](https://supabase.com/docs/guides/storage/schema/design):
  server-only copy ownership, versioning-dependent move semantics and
  the distinction between Storage metadata and object bytes.
- [GDPR official text](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng).
  Final operator documents, identity verification details and lawful
  retention decisions are part of #320.

## Verification matrix (disposable Auth + PostgreSQL + Storage)

Use only synthetic accounts/files/homes in the approved isolated test
environment, verify exact target, include desktop/mobile and cleanup.
No personal exports or backup data in CI logs/artifacts.

- Two members sharing one household; another home with independent owner;
  a user with multiple memberships; synthetic sole-member household.
  Confirm own personal export excludes the unrelated household, another
  member's settings/identity and auth secrets. Selected household export
  is minimized and versioned, preserves units, and includes only eligible
  referenced fixtures. Invalid scope, unknown row type, altered account ID,
  stale-auth rejoin, invalid token, revoked membership during paging,
  interrupted/oversize attachment, path traversal and partial archive
  handling all exercised.
- Closure preview and cancel cause zero row or object writes. Wrong
  password/reauth, old refresh, expired/used challenge, different actor,
  stale household revision, owner transfer/leave races and duplicate
  confirmations fail closed. Shared owner closure blocks until real
  ownership transfer updates the FK; attempts to delete a shared home
  are rejected without data loss.
- Verify peer access to every retained item and shared attachment
  before/after closure, exact bytes and references, no orphaned files or
  owned retained Storage blocking Auth delete. Fault-inject copy/read/
  reference-switch/remove and Auth response-loss separately. Retried jobs
  converge; canceled jobs don't silently resume. Counts, receipt totals
  and idempotency behavior conserved; no leakage from old bearer, fresh
  rejoin or stale signed link after their separately verified cutoff.
- Current browser's own offline drafts and local account state do not
  cross into another person's account; no claims about remote erase.
  Check verified session revocation and no further notifications.
- Restore rehearsal in isolated environment verifies deleting a restored
  closing identity/membership again without destroying a retained home.
  Track exact synthetic cleanup: users, sessions, homes, operation receipts,
  notifications, jobs/markers and Storage objects.

Suggested release order: (1) technical inventory and policy/UX decisions
(this document); (2) read-only personal export, then explicit shared
household export and attachment handling; (3) closure preview and challenge;
(4) #322-dependent retirement/ownership and verified Storage transfer;
(5) idempotent Auth deletion and restore test; (6) final #320/#324
coordination and approved production deployment. Keep #321 open until its
end-to-end acceptance criteria are met. None of the plans here authorize
real data access, migration, provider configuration, external email,
account removal, or production deployment.
