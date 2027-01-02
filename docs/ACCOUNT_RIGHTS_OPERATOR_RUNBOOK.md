# Account rights: private operator handling and closure preflight (#321)

**Draft for owner review — no public policy, data access, account changes,
mail, retention setting or deployment authorized by this document.** The
profile-only prototype (Stage A0) remains dormant. This runbook is a
separate next step: operator handling and a read-only closure risk
diagnostic. It does not implement self-service household export or account
deletion, and it does not close #321.

## 1. Receive, verify, scope

The owner selected `privacy@squiroo.app` as the privacy contact, and its
test inbox and notice were verified. An inbox notification is a cue to
review the request; it is not proof of identity or authorization. Keep
incoming correspondence in the restricted support channel. Do not copy
messages, exports, emails, addresses, tokens, household IDs or documents
into a public issue or CI artifact. Do not connect additional services or
create a new case database for this stage.

For each request, record only the minimal restricted case reference,
received date, acknowledged date, requested right(s), identity-verification
status/method, reviewed scope, exact response deadline, status, next step
and outcome. A private case record may be linked to the original message
rather than duplicating it. Set the retention and location of this record
only after the owner has reviewed #320/#324; until then do not introduce a
new persistent collection by default.

1. Start the deadline from receipt, not from opening an inbox notification
   or completion of internal engineering work. The GDPR baseline is a
   response without undue delay and within one month; a justified extension
   of up to two further months depends on complexity or request volume.
   Explain the extension within the first month. If declining to act, give
   the reason and complaint/judicial-remedy information within the required
   period. Calendar calculation, identity-related timing and exceptions
   need review for the actual case; do not treat these as automatic
   extensions.
2. Identify the request: access, correction, erasure, restriction,
   portability, objection or a distinct household exit. Clarify only what
   is needed; do not insist on a technical category or a specific form.
   Open one case for related rights, with separate tracked outcomes.
3. Identify the requester proportionately. A verified account and fresh
   normal sign-in are the preferred technical evidence when available;
   a sender address, copy of a screenshot, bearer token, browser cache
   or claimed UUID alone is not proof. For a signed-out or inaccessible
   account, use a separately reviewed identity-recovery procedure. Where
   identity is reasonably doubtful, request only necessary additional
   evidence. Never ask for a password, OTP, recovery code, access token or
   ordinary email containing an identity-document scan. Don't tell an
   unverified person whether another account exists.
4. Distinguish the person's own account/profile and attributable personal
   information, a selected shared household's working records, restricted
   provider/support records and browser-only state. Do not treat a
   household name or invitation code as authorization or export one
   household just because another is visible. Verify every required scope
   before reading any private data. #322 must close the session/membership
   boundary before privileged shared export is enabled.

## 2. Respond and deliver safely

| Request | Proposed handling; manual review required |
| --- | --- |
| Access | Confirm the processing scope only to the verified requester, review relevant personal data and the information required by Art. 15. Check for third-party data and omitted providers/support records. A0 profile JSON is only a subset. |
| Rectification | Identify the incorrect personal fact and appropriate safe edit path. Preserve shared purchase, recipe and stock history unless separately justified and authorized. Document what was corrected or why further review is needed. |
| Portability | Assess applicability under Art. 20; prepare machine-readable eligible data. Do not claim that a profile-only file covers holdings or a shared household. Manually review the scope/format and attachment entitlement. |
| Restriction or objection | Route to owner/legal review of the particular processing and lawful basis; record any approved suspension, affected processing and re-evaluation. No automatic account lock/deletion from inbox mail. |
| Erasure | Establish the exact verified account and erasure scope, applicable retention exceptions, shared ownership and dependent objects. Do not forward the request to an automated Auth deletion, SQL command or membership mutation. |

Before delivering any sensitive response, check the exact verified recipient,
authorized scope, file completeness, and secure delivery channel. Ordinary
email notifications contain only non-sensitive status/reference information;
do not attach household exports, personal data or signed Storage URLs to
them. Agree an appropriate secure communication/download mechanism with the
owner and requester. The receiver controls files already downloaded to
their devices; remote erasure of those copies is not promised.

If any scope, delivery, third-party rights, legal basis or retention
decision is uncertain, make a documented manual-review step instead of
fabricating a complete result. Provider logs, backups and private support
data remain outside the A0 feature. Review the current provider retention
and subsequent backup reconciliation under #324.

## 3. Account closure — risk diagnostics, not permission to delete

A request for account erasure must be handled without conflating these
operations:

- Removing an account's own access and memberships vs deleting a shared
  household. The database FK `households.created_by` cascades on Auth
  identity deletion. A shared FK-owned household remains blocked until
  ownership can be safely transferred in #322 and verified.
- A sole-member household and every other membership require explicit scope
  decisions; no silent automatic household erasure.
- Auth session revocation, bearer expiry and Storage ownership/references
  are separate controls. An old bearer may persist until expiry on a route
  without a live-session boundary. A user owning Storage objects may block
  Auth deletion. Do not assume a sole owner or an empty profile has no
  dependent data.

A narrowly scoped private SQL diagnostic is prepared in
[account_closure_preflight.sql](../supabase/operations/account_closure_preflight.sql).
It uses a required typed verified account UUID, a bounded read-only
repeatable-read transaction, and no new RPC, migration, grants or
persistent state. It returns counts, categorical review requirements and
`closureAuthorized: false`; never names, emails, identifiers, object
paths, contents or tokens. The shared query also detects a household whose
FK owner is the target but whose membership is missing, and conflicting
Storage owner fields. An unknown or anonymous target returns no counts.
Zero counts still require review.

**Before any use on real records:** get explicit owner authorization for
the exact requester and narrow scope; independently verify the target
database/project and the requester/account UUID; use the approved direct
TLS-verified connection and sufficient read permissions, in a restricted
operator environment. Do not derive the UUID from public chat, email
alone or any unverified requester-supplied values. Keep results private.
RLS-dependent visible-row-only queries do not establish completeness;
the wrapper sets `row_security = off` so RLS-filtered reads cannot silently
yield a safe-looking zero. The setting does not grant bypass privileges.
If the effective production schema has changed, missing columns/permissions
must cause failure and review, not a bypass. No production query has been
executed.

Check the returned review flags, not a Boolean eligibility decision:

- `transfer_shared_ownership` / `explicit_sole_household_decision`:
  resolve real ownership and consent separately.
- `resolve_ownership_inconsistency` / `account_for_all_memberships`:
  verify all related households and the owner FK; no blind fixes.
- `revoke_sessions_and_verify_cutoff`: counts are physical session rows,
  not proof of live sessions or proof that all old requests are denied.
- `resolve_owned_storage_before_auth_delete` /
  `resolve_storage_ownership_disagreement`: use supported Storage API and
  review authorized file references and actual bytes before any account
  retirement. The count is metadata only, not a file backup. A zero count
  is not proof that no retained shared files refer to the account.

The diagnostic is a point-in-time read, not a guard or a durable consent
token. The eventual closure implementation must lock/revalidate exact
scope, use #322's verified boundary, require a fresh single-purpose
confirmation and reconcile all Auth/Storage/database/backup outcomes
before claiming success. Never copy a case's ownership operation into
GitHub. This stage does not create an account-deletion command.

## 4. Case handling states and recovery

Proposed restricted case states: received, awaiting verification, verified
scope, reviewing, waiting on technical/legal prerequisites, ready for
owner-approved response, response delivered, or outcome unresolved.
Do not store raw export payload in a status field. For closure, only
after approved prerequisites may a future system communicate confirmed
execution, failure or recovery-pending; prior states cause no deletion.

A lost response is not proof of an unsuccessful or successful operation.
Reconcile the exact approved scope before retry. A restored backup may
contain previously erased records. Before connecting any restored data
to a live application, reapply and verify the approved erasure/tombstone
set and retention rules. Never recreate an Auth identity or share a
restored household merely to hide an uncertain deletion.

## 5. Owner decisions and verification gates

- Approve the restricted identity-verification alternative for people who
  cannot sign in, secure delivery method, case location/access and actual
  retention/expiry before operating this workflow. Confirm one-month due
  date monitoring and accountable operator. Align with legal disclosures
  in #320, verified backups in #324, support/incident handling in #325 and
  membership/ownership/session cutoff in #322.
- In an isolated synthetic test, verify a shared owner, sole owner,
  other-household membership, owner-FK missing membership, unrelated home,
  ordinary account with no related rows, anonymous and unknown account.
  Exercise missing/invalid UUID and permission errors without returning
  identifying data. Verify Storage owner fields/metadata with the actual
  provider API in isolated testing, not direct writes to provider tables.
- No production scope, staged grants, exports, replies or real closure
  workflow is authorized here. Keep #321 open.

## Official sources checked 2 January 2027

- [Regulation (EU) 2016/679, Articles 12 and 15–21 — EUR-Lex](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng/):
  response timing and verification, access and third-party rights,
  correction, erasure/retention exceptions, restriction, portability and
  objection; final operator/legal decisions still require review.
- [Supabase Auth user management](https://supabase.com/docs/guides/auth/managing-user-data):
  currently valid JWTs, live-session checks, owned Storage deletion blocker.
- [Supabase Storage ownership](https://supabase.com/docs/guides/storage/security/ownership):
  owner information and supported object operations.
- [Supabase Auth Admin deleteUser](https://supabase.com/docs/reference/javascript/auth-admin-deleteuser):
  server-only privileged action; no deletion implemented by this stage.
