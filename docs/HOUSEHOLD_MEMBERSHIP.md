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

This phase is deliberately separate from member removal, leaving, ownership
transfer, account erasure or session/cache invalidation. Do not mark BETA-03
complete or deploy the partial branch as a completed lifecycle. Removal and
transfer must share the same transaction serialization and preserve remaining
members' records. The next phase must include stale session/outbox protection,
Storage and Realtime authorization, owner reference changes, and coordinated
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
- Run the full isolated V2 matrix, including migration and fixture cleanup,
  before any release. A local standalone PostgreSQL check can verify behavior
  of the SQL against synthetic schema fixtures but is not evidence of full RLS,
  API, Realtime or hosted authorization.
- Production migration and application deployment require separate explicit
  approval and verified backup. No real household or production test writes.
