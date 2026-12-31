# Household access lifecycle (BETA-03, #322)

## Invitation management (first implementation phase)

In Settings, an authenticated household member can refresh the current
invitation and see their own role. The code is hidden until explicitly
revealed and copied only on request. The owner can renew, disable, or enable
invitations after explicit confirmation. Existing members are not removed
by any invitation action. New codes use the database's random UUID generator,
and previous issued codes are never reissued during the household's lifetime.
Existing codes remain unchanged when the migration is installed.

The database is the authorization authority. The mutation checks the owner's
live membership and compares an opaque revision under a household row lock.
Join and invitation mutations serialize on the same row; stale mutations
(including stale disabled snapshots) fail. A lost mutation response does not
cause an automatic retry or a displayed confirmed code until a fresh read.
Issued-code digests are inaccessible to ordinary API roles and are removed
with the household. No identities, household records or secret codes are
included in documentation or logs.

## Membership identity and ownership transfer (second phase)

Each membership receives an opaque, immutable ID on creation. A fresh join
after a future removal will have a new ID; repeat joining while still a
member keeps the existing ID. These IDs will later scope any revocation
and queued/offline operations. This phase does not implement that revocation.

Members can open a role list for their own household in Settings. It returns
only instance codes, roles and a self indicator, not other members' emails
or Auth metadata. An owner compares the recipient's code with that person
and explicitly confirms transfer. The old owner remains a member, the
recipient becomes owner, and shared stock, files, recipes and other data
remain untouched.

The transfer RPC checks the live owner role, exact ownership revision and
recipient instance under the household lock shared with invitation changes
and joining. It updates the role pair and the existing owner reference in
one transaction. The new revision prevents repeating a stale transfer;
invitation administration is revalidated without rotating the code. A lost
response requires a fresh read before another transfer. The migration
fails closed if existing ownership records are ambiguous; never repair or
delete real records automatically.

Member removal, leaving, account erasure and stale session/cache invalidation
are still deliberately excluded. Do not mark BETA-03 complete or deploy the
partial branch as a completed lifecycle. The next phase must include stale
session/outbox protection, Storage and Realtime authorization, and coordinated
account closure (BETA-02/BETA-04). Never delete a shared household as a side
effect of closing an account.

## Validation and release

- `supabase/tests/household_invitation_lifecycle.sql` exercises the RPCs using
  rolled-back, synthetic fixtures, including denied callers, stale revisions,
  rotation, revocation, reactivation and non-reuse.
- `e2e/v2/accounts-access.spec.js` covers the actual Settings journey with two
  legitimate users and a separate authenticated account; the original
  authentication and invitation-copy cases remain covered.
- `tests/integration/ux02-household-settings.test.jsx` covers confirmation,
  cancellation, member restrictions, clipboard feedback and lost responses.
- `supabase/tests/household_ownership_transfer.sql` checks denied callers,
  cross-household recipients, stale revisions, identity immutability, exactly
  one owner and preservation of shared records after transfer.
- `tests/integration/household-ownership-settings.test.jsx` checks explicit
  confirmation, cancellation, member-only view, fresh-read recovery and
  malformed responses. The real V2 journey verifies both authenticated
  members and the owner reference, restoring the original fixture owner.
- Run the full isolated V2 matrix, including migration and fixture cleanup,
  before any release. A local standalone PostgreSQL check can verify behavior
  of the SQL against synthetic schema fixtures but is not evidence of full RLS,
  API, Realtime or hosted authorization.
- Production migration and application deployment require separate explicit
  approval and verified backup. No real household or production test writes.
