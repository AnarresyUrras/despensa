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

## Private Realtime transport (third phase, database foundation)

The additive migration adds receive-only private Broadcast channels named
`household-sync:<membership-instance>`, authorized by a current membership
row owned by the authenticated user. Restrictive policies reserve this prefix
from unrelated broad policies. The client cannot publish into the namespace.
The server sends only an invalidation, with no business fields (the Realtime
service may append its own random message UUID). Statement triggers notify
current members once per touched household per insert/update/delete statement.
The message does not grant data access; authenticated API reads remain subject
to RLS. Retired membership topics are not reused on rejoin. A notification
already queued in flight or an earlier message replay is not proof of access.

The existing Postgres Changes publication is intentionally retained to avoid
breaking open clients. This database-only phase is **not the cutover**. Next,
update the normalized sync client to subscribe privately, pin the membership
instance during authenticated reads, revalidate on reconnect/foreground and
periodically, close write admission and clear stale displayed snapshots on
access loss, and scope persisted outbox entries to that instance. Check full
legacy/V2 compatibility and client recovery. Only after a verified rollout
and old-client policy can the old publication be removed; until then the old
DELETE metadata path is still present. No removal or account deletion API is
introduced here. An offline device cannot be guaranteed to erase previously
viewed information remotely.

The SQL regression checks private fanout, read/insert denial, synthetic
retirement and rejoining. The isolated V2 WebSocket test uses real authenticated
member and outsider sessions to check subscription, notification delivery and
send denial. The local SQL rehearsal uses PostgreSQL 17 with a provider-shaped
Realtime shim; actual WebSocket behavior is verified only by the isolated
Supabase run. Validate the managed project's Realtime policies and quotas
before any production migration. See official [Realtime Authorization](https://supabase.com/docs/guides/realtime/authorization)
and [Broadcast](https://supabase.com/docs/guides/realtime/broadcast).

### Private client experiment (phase 3b)

Only the isolated loopback V2 browser-test target can opt into the new
transport (`VITE_PRIVATE_REALTIME_ENABLED=true` **and** the fixed disposable
Supabase URL). Normalized clients join their verified own membership topic,
never fall back to the legacy topic if verification fails, and consume only
invalidations. Existing V1 clients continue using the existing path.

Initial reads, notification refresh and reconnect check a fresh Auth identity
and an exact RLS membership instance. A foreground or visible 30-second probe
also checks access even while the outbox is busy. Loss or unconfirmed access
closes the old write scope, clears confirmed displayed data and removes the
channel. The same still-valid instance can be explicitly reloaded; a changed
instance cannot reopen the previous in-memory scope. Actual queued operations
also check the pinned membership ID when a runtime verifies authorization.
The test distinguishes the real backend's private Broadcast/RLS behavior from
a simulated RLS-filtered browser response used to verify clearing/reload.

**Do not enable on a hosted or production project.** The durable outbox and
receipt/cooking draft keys remain household-scoped for now; a restarted device
must not automatically replay entries from a retired instance. Before any
removal or rollout, add durable membership-instance keys, explicit handling
of older unscoped operations, and membership-instance checks at the server's
mutation boundary to cover an already in-flight request after rejoin. The
current app cannot guarantee revocation of already downloaded files or a
client that never reconnects. Old Postgres Changes publication remains intact.

### Durable membership-instance scope (phase 3c)

In the isolated private-client experiment, the durable outbox, attachment
operation records, worker lock and cross-tab notification key use a fourth
component: the verified immutable membership ID. The three-component legacy
key is unchanged. The same membership can recover its pending operations on
page/device restart; a different membership never lists, submits, reconciles
or discards the old queue. The repository reports only the number of pending
entries under previous/unidentified scopes for the exact account, project and
household, without exposing request payloads or enabling retry/discard from
the new scope. Records remain stored; no automatic conversion or deletion.
Receipt and cooking drafts also include the membership ID and do not resume
across rejoining. Temporary offline UI retains the last pinned draft key,
not an unscoped fallback. Their existing retention behavior is unchanged.

This is not authorization to replay old records: an operator still needs a
separate explicit recovery process for an older unscoped queue. It is not a
server-side revocation guarantee either. Before allowing membership removal,
verify the membership instance at the server's transaction boundary (including
in-flight requests and older clients), and coordinate the rollout and legacy
publication cutover. The private transport flag remains restricted to the
disposable loopback stack. No changes to production, existing households or
commercial provider settings.

### Scoped mutation boundary (phase 4a, additive server foundation)

The new normalized workflow facade is security-invoker, has a fixed
search path and a static allowlist of existing workflow signatures. It
calls a narrow helper in a non-exposed schema to validate the authenticated
actor's exact membership UUID and lock the membership, active v2 storage
contract and household in that order. The target RPC still validates its own
payload, permissions and receipt. The separate consumption catch-up facade
revalidates membership in its own transaction before doing work.

Scoped operation UUIDs bind to exactly one membership instance in a private,
RLS-enabled ledger. A successful retry on that same instance uses the
existing operation receipt; a new/retired instance cannot adopt it. The
binding rolls back with a rejected mutation. Legacy, already-recorded
operations are not silently adopted. Bindings retain opaque instance IDs
even after retirement; household deletion cascades them. Account erasure
must later address the associated audit records, not delete shared stock.

The owner transfer's target row uses a no-key-update lock, compatible with
an in-flight membership key-share lock. Ownership updates change role,
not membership identity. Future revocation must acquire the retiring
membership lock before the household lock, then verify the lifecycle
revision; do not introduce removal APIs in this phase.

The facade is additive: legacy endpoints remain accessible, so this is not
a global cutoff. A legacy request racing a scoped request or acting after
rejoin cannot be claimed blocked until the legacy routes are closed.
A local PostgreSQL 17 rehearsal observed the actual row-lock wait during
synthetic retirement and during ownership transfer, with neither duplicate
mutation nor deadlock. The SQL test rolls back all synthetic fixture writes;
the real isolated API test sends concurrent identical operation requests.
Next connect the isolated private-client outbox and catch-up calls, test
in-flight/rejoin through that browser path, audit direct RPC and Storage
paths and plan explicit old-client recovery. No hosted/production
activation, member removal, account erasure or change to data access.

### Scoped outbox transport (phase 4b, isolated client)

The private-client outbox sends its normalized workflows through the scoped
facade with the persisted membership ID, including purchase payloads and
the reconciliation/retry sequence. The original operation UUID and business
payload do not change; the original strict receipt validation remains in
place. A scoped authorization denial preserves the queue as requiring
authorization, not proof of rollback. There is no retry through an older
unguarded endpoint, and an unsupported legacy operation kind is rejected
before attachment upload. Unscoped legacy clients retain their prior path.

The real ephemeral browser matrix now intercepts the normalized workflow
identity inside the scoped request, rather than assuming a dedicated RPC
URL for each workflow. It still exercises committed-but-lost responses,
stale edits, cancellation, receipt import and stock conservation.
Retirement is not a public operation; the browser test deliberately
substitutes a stale instance ID and the actual isolated API must reject it.
SQL tests cover actual synthetic retirement and rejoin. This still does
not authorize legacy cutover or cover direct settings RPCs, files or
membership lifecycle mutations; those require further guards and tests.

### Scoped direct settings (phase 4c, isolated client)

Typed invoker facades lock the exact verified v2 membership before calling
existing settings APIs for consumption rules, restock email, promotions,
food budgets, invitations and ownership. Original business checks and
return types remain unchanged. The invitation, membership and email
preference read APIs are also pinned; other settings reads retain existing
RLS. No direct settings facade grants access to arbitrary RPC names or
table writes. The experimental client never falls back when a verified
pin is unavailable; its settings/consumption/budget views are keyed to the
membership scope so a changed instance cannot adopt a pending editor.
Legacy ready v1 and hosted clients still use the existing paths.

This boundary is additive only. Notification personal-state/preferences
and Storage are separate remaining write paths, and older unscoped
endpoints are not yet revoked. Their audit and explicit coordinated cutoff
remain necessary before any membership removal can be activated.

### Scoped personal notification state and new attachments (phases 4d–4e)

The isolated client reads and writes notification preferences and paginated
personal state through typed membership facades. They use the authenticated
actor, not a supplied user ID. Scope changes invalidate outstanding requests
and reset the visible state. Direct legacy notification table paths remain
available while migration compatibility is required.

New attachments use immutable, membership-scoped object names in the existing
private household folder. The restrictive insert policy checks exact live
membership and the v2 storage contract, including malformed reserved names.
The restrictive update policy prevents overwriting or moving those names.
The scoped outbox checks its persisted identity and never renames an old
prepared upload to a new membership. Shared references and existing objects
are preserved. The real isolated desktop/mobile Storage API tests check
upload, signing denial for unauthorized names, overwrite, copy/move, peer
reads and outsider denial, including original bytes. Legacy names, shared
reads and deletion remain compatible. This is not a complete removal barrier:
already issued signed links, legacy upload paths and other unscoped endpoints
still require an explicit cutover.

The branch-only cutoff proposal is in [HOUSEHOLD_MEMBERSHIP_CUTOVER.md](HOUSEHOLD_MEMBERSHIP_CUTOVER.md).

### Strict recipe/catalog metadata extension (staged, inactive)

The #415 staging reconciliation preserves the original one-time session floor
and accepts exactly two additional known catalog bodies (#406 prepared yield
and #411 full product editor), not a flexible signature. All three deployment
orders (floor before #406, between #406 and #411, or after #411) converge to
the same reviewed session-gated hash
`5153c3b55177a2159015f1e578ae89c0fd5eb7424b6f1dcdb4f449fa73eb9e94`.
Local disposable PostgreSQL verified the exact function identity, owner,
configuration, privileges, all 32 direct-route stale/signed-out denials and
zero residual homes/users for each order. Deliberate unrelated #411 source
drift caused the entire #322 migration to roll back.

`20270314_household_strict_recipe_catalog_cutoff.sql` requires the existing
seven-route scope registries to be dormant and the exact installed #415
catalog/session source. It then expands the existing private scope to three
related business routes: recipe edit/create/delete, recipe ingredient
assignment and canonical catalog/price editing. The last route can also repair
redundant linked recipe barcode evidence, so it must share this boundary.
No registry is populated, no new public API or grant is added, and all old
business logic and receipt rules remain unchanged. The final strict-gated
catalog hash is
`8d9737a96451580f6b0f7bbc1bf944fff2e101ce5bf9529376e51b00dc40452c`.
This separate extension must come **after #415**; do not install it against
the earlier catalog-only body or bypass the exact checks.

The isolated SQL contract tests direct refusal and typed scope admission,
exact recipe-unit change, ingredient association and canonical g/ml/EAN
correction with redundant barcode update, unchanged physical stock and
historic rows, replay, stale mutation rollback and no persistent marker.
A real Auth/PostgREST fixture additionally tests a verified fictional marked
household, direct/old receipt denial, cross-account/cross-household denial,
retired session after same-account rejoin, fresh session admission, scoped
operation reuse, unmarked-home compatibility and cleanup. The local PG17
rehearsal used partial Auth and original function bodies; the full ephemeral
provider and browser matrix must be independently green before consideration
of release. No removal or strict mode is enabled.

Remaining gates: purchase/cooking/freezer and other normalized writes not
already explicitly scoped; complete legacy read/write and Realtime publication
cutover; authenticated Storage read/signing boundary and outstanding CDN/
bearer link drain; explicit old queue recovery policy; retirement transaction
and account closure coordination. The user's requirement for a fresh login
after rejoin remains enforced by the session floor; it is not a claim that
downloaded/cached data can be erased remotely.

### Strict purchase and accounting extension (staged, inactive)

Migration `20270315_household_strict_purchase_cutoff.sql` expands the same
private, dormant typed scope from ten to fourteen routes, covering receipt and
delivery-invoice purchase registration, recipe-shortage purchase confirmation,
historical package correction, and accounting-only or stock-adjusting expense
void. No business calculation, receipt format, historical values, privileges,
or public signature are changed. Registration deliberately retains its original
`p_purchase` argument and exact replay receipt shape (no synthetic replay flag).
The other three routes preserve their existing replay flag.

Exact source fingerprints, security definer status, ownership, configuration,
ACLs and single lock anchors are checked, as are the previous ten-route constraint
and both gateway definitions. The migration locks both empty scope registries;
it refuses to expand an active marker or adopt any old operation. Nothing
activates strict mode. Unmarked households continue the original transport.
The prior unscoped receipt cannot be claimed even through the typed gateway.

Disposable SQL and real Auth CI fixtures cover all four routes, paid amount and
physical stock invariants, package correction and stale snapshot rejection,
cart reconciliation, exact receipt replay, accounting void preservation, foreign
membership and retired-session rejection, isolated unmarked home compatibility,
and zero fixture residue. Physical-device operation and production activation
are not tested or authorized by this staging work.

### Strict freezer extension (staged, inactive)

Migration `20270316_household_strict_freezer_cutoff.sql` expands the same
fourteen-route private typed scope to twenty routes: freezer layout mutation,
freezer batch creation, portion adjustment, portion transfer, frozen ingredient
metadata edit, and batch clearing. Original session guards, lock order, exact
business validation, transaction receipts, function ownership/config/grants,
and compatibility for unmarked homes remain unchanged. The layout guard follows
the original household existence check so its PL/pgSQL `FOUND` semantics are
preserved. The shared creator helper still has the independent private
V2-transaction marker authorization; an old alias cannot forge it.

The previous fourteen-route constraint, fixed gateway bodies, and all six
sources are fingerprinted; expanded registries must remain empty. No marker is
activated. Disposable SQL and real isolated Auth CI fixtures cover all six
routes, legacy receipt non-adoption, direct denial, fresh membership after
retirement, exact replay, stale snapshots, portion conservation, ingredient
metadata, and privacy of the marker. Local partial PostgreSQL additionally
covers five actual writes, creation direct denial and scoped input validation;
the complete batch creation uses the shared helper available in full CI.
The cooking lifecycle still has separate shared aliases, plans, and write paths
and must not be regarded as a complete strict revocation boundary yet.

### Strict cooking and meal-plan extension (staged, inactive)

Migration `20270317_household_strict_cooking_cutoff.sql` expands the same
twenty-route private typed scope to twenty-six: set cooking slot, complete cooking,
recook, dated meal plan reservation, due-plan completion, and old completed
history cleanup. The two public cooking wrappers are fingerprinted unchanged;
their shared private INVOKER helper verifies the exact route-specific marker
after the original household lock and before opening the V2 transaction. Its
two existing action names map only to their corresponding normalized route names.
The original session, payload validation, receipts, paid/stock records,
ownership/configuration/function privileges and unmarked home compatibility
are preserved. The other four exact definer bodies receive the same guard.

No registry activation, new grants, or data writes. Migration requires both
registries dormant and verifies all prior fingerprints. Legacy cooking aliases
still require the independently private V2 transaction marker to mutate the
normalized storage; the hosted real Auth test rejects a forged opt-in flag.
Legacy `complete_meal_plan` similarly relies on V2 row-write authorization
for quantity and movement changes; legacy read surfaces and other settings,
location, recommendation and notification paths are separate remaining scope.
The existing private gateway continues rejecting receipt adoption.

Disposable SQL covers measured cooking, recook, eligible due deduction, and
all six scoped receipts/replays, including stale plan rollback. The partial local
PostgreSQL stack verifies the exact migration, four actual plan mutations
(including due completion), both shared-helper wrappers rejecting unscoped
valid requests and scoped payload validation; it lacks the full cooking
business helper, so the two actual measured cooking writes are reserved
for full isolated CI. Real Auth test additionally covers fresh/old session,
foreign households, future plan no-op, history cleanup, and marker privacy.

### Strict extended shopping (staged, inactive)

Migration `20270318_household_strict_shopping_cutoff.sql` expands the
twenty-six-route registry to thirty-two: recipe shortages, promotion-to-shopping,
recommendation save, automatic suggestion visibility, restock-to-shopping,
and restock lifecycle. Five exact definer bodies get the established guard.
The two unchanged restock wrappers are fingerprinted together with the private
definer they use. Unlike other old aliases, `add_restock_shopping_item` explicitly
supports V2 and opens the V2 transaction marker itself. Both its legacy and
normalized modes now pass the private scope check **for V2**, before this marker
or any receipt. The legacy action is not on the typed route allowlist: strict
V2 therefore cannot use it to bypass the boundary. Unmarked V2 and V1 retain
their original behavior. No privilege, receipt format or business calculations
are changed; no marker activation. Source and gateway fingerprints,
constraint shape and dormant registries remain mandatory.

Disposable SQL and real isolated Auth CI fixtures cover all six exact routes,
legacy alias denial before write and on replay, legacy receipt non-adoption,
cross-household and retired-member refusal, stale check rollback, exact
recommendation/offer data and no pantry/expense changes. The partial local
PostgreSQL fixture runs all six business mutations using exact route and
helper bodies and a synthetic consumption-rule row (full CI uses normal
rule registration). No physical device or production activation tested.

Remaining kitchen concern: `save_normalized_kitchen_layout_with_locations`
calls `save_normalized_kitchen_layout` using an independently generated child
operation UUID inside the same transaction. Marking both without a precise
nested scope would break legitimate parent operations. Do not loosen scope
matching or allow parent scope to authorize arbitrary child writes; resolve
that exact nested structure separately before enabling a strict household.

### Strict kitchen and pantry-location extension (staged, inactive)

Migration `20270319_household_strict_kitchen_cutoff.sql` closes the last four
formerly direct branches of the normalized inventory facade (32→36 routes in
the private inventory scope, plus the already separate manual shopping
scope). The facade no longer has a fall-through direct workflow branch.
Location management is guarded directly; V2 rename verifies its exact private
shared helper and unchanged V1/V2 wrapper signatures. V1 behavior is unchanged.

The nested automatic kitchen save is not granted a wider marker. The original
verified plain layout validator is moved unchanged except for the exact guard
into a new private INVOKER helper; API roles have no EXECUTE privilege.
The public plain-layout definer preserves its OID, owner, ACL, config and
signature, and invokes that helper with **no parent**. Only the exact
automatic-location parent definer invokes the same helper with its original
parent operation ID and a new generated child ID. The child requires that
same transaction's exact parent scope and workflow, distinct child identity
with no existing receipt, same actor, exact parent action, and a still
in-progress parent receipt. It cannot authorize itself, replay a completed
parent, adopt a child receipt, modify the scope marker, or alter unrelated
data. The original child receipt (not independently membership-bound)
remains immutable/unadoptable. Parent replay retains the same result and
does not create another child receipt. Unmarked V2 compatibility is preserved.

The exact migration checks owners, ACLs, search paths, source fingerprints,
unique anchor and parent call-site, previous constraint and dormant registries.
All four writes and the nested actual validator are tested in the local
partial PostgreSQL stack, including geometric rollback, child receipt trace,
direct and typed child replay denial, API helper refusal, and trusted-fixture
synthetic marker with completed/mismatched parent refusal. The full isolated
Auth/PostgREST CI additionally tests legacy aliases, old/fresh membership and
unmarked nested compatibility. No scope is activated, no production data is
modified. Other settings/notification actions, immutable attachment handling,
legacy read and Realtime publication, and membership retirement activation
remain separate; inventory facade coverage alone is not full revocation.

### Strict personal notification writes (staged, inactive)

Migration `20270320_household_strict_notification_cutoff.sql` closes the
remaining legacy direct notification-preferences and personal-state table
writes in a strict-marked household. Existing per-user/member RLS and SELECT
policies remain; six additional restrictive write-command policies disallow
direct INSERT/UPDATE/DELETE (both sides of row reassignment) for marked homes.
Direct write attempts via PostgREST INSERT/upsert report denial; UPDATE/DELETE
against an invisible writable row affect zero rows. The predicate discloses
no marker for unrelated households. Unmarked household direct compatibility
and existing foreign-key membership cascade are retained. The app's two
typed write facades still support exactly their original upserts.

The two original public INVOKER facades keep their identity, grants, search
path and signatures. Their exact original DML, auth.uid() row keys and
membership-generation/session lock move unchanged behind two fixed private
DEFINER functions owned by the verified table owner. Only those specific
operations are granted EXECUTE to authenticated on the unexposed schema;
no arbitrary user ID, table label, SQL or reusable marker can be supplied.
The exact live membership gate, original RLS source and ownership/ACLs are
checked before replacement. Table checks remain in force. No new direct
table grants, no activation, no member removal. The migration locks both
scope registries and both notification tables while confirming dormancy.

For future coordinated activation, acquire the same table locks with the
membership/contract/household activation lock order to drain in-flight
legacy notification DML before marking a household; do not casually toggle
a marker while another device writes. This is a prerequisite, not a command
or authorization to activate. Personal data cascade was exercised only
with synthetic memberships in isolated tests. Real Auth CI covers cross-
household writes, fresh/old sessions, retired instance denial, row privacy,
unmarked compatibility and cleanup. Settings RPCs and background worker
authorization, Storage and Realtime remain separately outstanding.
