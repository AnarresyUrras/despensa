# Guided household onboarding (#142) — implementation design

## Scope and dependencies

The guide is an optional presentation layer over the existing Squiroo
workflows. It does not create records, insert example data, migrate storage,
or introduce an alternative authentication or synchronization path.

- #138: local browser E2E infrastructure is available.
- The translation work for #140 and #141 reached the default branch in
  PRs #217–#219 before UI integration. All new guide strings are provided in
  German, Spanish and English.
- #107: follow the accessibility requirements and existing reusable controls.
- #109: reuse existing Squiroo wordmark, colors and typography.
- #208: the guide must use the current inventory location selector; it must
  not implement its own location or kitchen mapping logic.
- The storage-v2 audit identified existing v1-only mutation paths. Confirm
  each destination against the verified storage contract. Do not promise
  that an unsupported action works, or make it necessary to finish the
  guide. Coordinate those fixes outside this issue.

One issue, one branch and one PR. Final acceptance must be validated on the
current main branch after the prerequisites have merged; independent
preparation does not waive those prerequisites.

## Entry journeys

| Situation | Experience |
| --- | --- |
| Local/demo configuration | Explain that example data are fictional and changes remain on the device. Offer the guide voluntarily; keep existing local data. |
| Cloud configuration, signed out | Explain that signing in is required for synchronized household data. Use the existing authentication form. Do not offer a local/cloud switch unless the application supports it. |
| Signed in, verified absence of membership | Explain creating a new household versus joining an existing one using its invitation code. Keep the existing HouseholdSetup forms; no duplicate forms or RPCs. |
| Newly created household, confirmed snapshot | Surface a dismissible welcome card on the dashboard. Begin the optional guide only on explicit request. |
| Successfully joined household, confirmed snapshot | Offer a brief optional orientation. Show existing data intact and do not suggest recreating locations or layouts. |
| Returning or established household | Normal dashboard without interruption. A permanent entry in Settings lets a user start, resume or restart the guide. Never infer new-household status simply from an empty stock list or missing progress on this device. |
| Loading, offline without verified membership, error | Preserve the current authentication/sync notices and guards. Do not interpret an uncertain membership or incomplete snapshot as a new household. |

Use the verified outcome of existing create/join workflows to distinguish
a creation or invitation during the current session. Offer the guide only
after the correct account and household snapshot is established. An
unverified, in-flight, failed, or stale response must not trigger the offer.
If the page is reloaded before the optional offer is presented, Settings
remains the explicit entry point. Do not persist a pending invitation code
or make onboarding the authority for membership.

## Mobile-first guide

Use one compact, inline card on the dashboard, not a blocking modal or a
full-screen tour. It contains a short heading, progress expressed as resolved
steps out of the total, a list of steps with distinct completed/skipped
states, and a dismiss action. A completed step can still navigate to its
feature while guide progress remains intact. A dismissed guide stays out
of the dashboard until explicitly resumed. Returning users may reopen the
guide in Settings; restart resets guide progress only.

At narrow widths, show each step in a stacked row with a short title, one
helpful sentence, the action and a discreet skip button. At desktop widths,
use the same reading order and an inline card within the existing content
width. Do not require a fixed-height panel, horizontal scrolling, a carousel,
or a time limit. Do not use decorative badges or repeated explanations.

### Stable step IDs and destinations

| ID | User-facing purpose | Existing destination | Completion evidence |
| --- | --- | --- | --- |
| `locations` | Understand where food is stored | Inventory (stock view) | User confirms that they reviewed existing locations. |
| `firstProduct` | Add or understand the first stored product | Existing inventory entry actions (barcode or manual) | Confirmed successful stock write in current scope, or explicit acknowledgement of existing stock for an invited/returning member. Do not treat opening or submitting a form as success. |
| `kitchen` | Optionally explore kitchen layout and mappings | Inventory (kitchen view) | User confirms review; never implicitly create a layout. |
| `freezer` | Optionally explore freezer organization | Freezer view / existing layout view | User confirms review; never implicitly create compartments. |
| `recipes` | Find recipes and understand cooking | Recipes library with a separate localized example and existing cooking mode | User confirms review or finishes the isolated example; never create a household recipe or consume portions for the guide. |
| `shopping` | Understand shared shopping | Shopping view | User confirms review; never auto-add or mark an item. |

All steps are optional, including the recommended first product. Skipping
a step records it separately from completion; progress must not claim that
the underlying workflow happened. The task is orientation, not a mandatory
household configuration wizard. The guide may explain how to invite someone
using the existing Settings flow; it must not copy, reveal, or persist the
invitation code on its own.

Navigation must call the same guarded App navigation action as the normal
menu and set the relevant existing feature subview only once the destination
is allowed. Do not bypass an open receipt, cooking session, pending write or
storage-version guard. Return focus to the destination heading after guided
navigation and provide an explicit, persistent way back to Settings/dashboard.

## Progress model and persistence

The initial implementation in `src/features/onboarding/onboardingProgress.js`
is deliberately independent of React, application translations, and
household data. The reducer accepts explicit start, dismiss, resume, restart,
complete and skip actions. All steps are resolved when the guide reaches
finished status. Repeated skip actions must not downgrade a completed step.

The progress record is versioned, device-local and separate from the
inventory cache. Cloud scope includes the normalized Supabase project origin,
verified user ID, and verified household ID; the local/demo mode has a
separate namespace on the device. Reuse the current outbox scope validation
to reject malformed IDs or project URLs, without using the outbox itself.
This is a convenience preference, not authentication or authorization.

- Persist only version, scope key, guide status and fixed step IDs/statuses.
  Do not persist household names, product names, invite codes, credentials,
  recipe details, snapshots or analytics.
- Never fall back from an incomplete cloud scope to the local/demo key.
- Treat malformed records, wrong version or wrong scope as absent. Reading
  progress is non-mutating and never starts the guide.
- Storage failure must be surfaced in the guide without blocking the real
  feature workflow. Allow in-memory guide use until reload; report that the
  progress could not be saved. Do not imply progress syncs between devices.
- A session or household change must synchronously conceal stale guide
  content and discard its in-memory state before reading the new scope.
  Do not run delayed callbacks for an old scope or create progress merely
  from an old offline membership cache. Key any guide owner by verified scope.
- Restart must not call any household or inventory persistence method;
  it replaces only this progress preference.
- A confirmed write must be scoped to the current account and household.
  Treat pending/queued/failed writes as unconfirmed, even if an optimistic
  projection already includes their data.

No Supabase migration, new tables, environment variables or dependency
installation beyond existing project dependencies is required.

## Integration phases (same branch and PR)

1. Isolated progress model and focused unit tests.
2. After #140/#141 completion, add the localized card and accessible
   checklist, Settings entry, and the scoped lifecycle hook. Use German keys
   under `onboarding.*`, then provide complete Spanish and English resources.
   Use the existing AppLocale provider and formatter; never persist labels.
3. Integrate with the verified membership and snapshot lifecycle, existing
   App.navigateTo, and existing inventory success callback. Retain all
   current storage contract, offline/outbox and session guards.
4. Integration tests for visible journeys and failure states; browser tests
   for desktop and narrow mobile on all released languages. Audit real and
   demo modes separately.
5. Update user-facing documentation and run the complete repository quality
   checks. Require separate authorization and an isolated cloud verification
   before any production rollout.

## Verification matrix

| Scenario | Required assertion |
| --- | --- |
| Local demo, first visit and returning visit | Clear demo label; guide optional; starting/skipping/restarting writes only guide preference, not inventory or layouts. |
| Signed-out cloud | Existing login/register flow intact; no household progress scope. |
| Verified create and join | Original RPCs called only by explicit form submission; completion after correct snapshot; join preserves existing locations, stock and layouts. |
| Existing or empty established household | No mandatory setup or record creation; manually accessible guide. |
| Successful first product | Checked only after confirmed write for current scope; product draft and selection persist according to existing rules. |
| Failed, cancelled, queued or offline action | No false completion, no automatic retry or state mutation from the guide. |
| Invalid/different session, account, project, household or local mode | No progress leakage; stale completions ignored. |
| Storage unavailable or corrupt | Recover safely, show persistence status, no unintended inventory writes. |
| Reload, dismiss, resume and restart | Correct per-device progress and no mutation of household data. |
| German, Spanish, English | All added application keys translated; canonical IDs unchanged; keyboard and touch, focus, readable wrapping and no horizontal overflow. |

## Usage and implementation details

- In local mode, a device without a demo cache is offered the optional guide.
  Existing local users can start it in Settings. Local/demo data never becomes
  a connected household merely by using the guide.
- A newly created or joined household receives the optional offer only once
  membership and the current snapshot are confirmed. If membership lookup
  fails, the user must retry the lookup instead of being offered create/join
  based on an uncertain result. A transport error or failed follow-up read
  after create/join also requires a membership recheck, while a confirmed SQL
  validation error retains the form and draft. Ordinary household initialization is unchanged.
- Connected households with unconfirmed snapshots (including offline mode)
  temporarily hide the guide. After confirmation, device-local progress is
  restored for the same scope. There is no cross-device progress sync.
- Review locations, the kitchen, freezer and shopping using their existing
  screens. The first-product step offers the existing barcode and manual
  entry actions, including the supported normalized v2 barcode workflow.
  Saving a valid product completes the step only on the existing successful-save callback; members can also acknowledge existing
  stock. All steps can be skipped. No existing record or protected storage-v2
  workflow is unlocked by the guide.
- The recipes step opens the Recipes library and displays a localized sample
  card alongside, but not as part of, the user’s saved recipes. The card is
  visible only during the guided visit and never stored as household food. It launches the existing cooking mode with a demo-only finish action.
  Ingredient checkmarks, portions and timers stay in the demo; leaving or
  finishing cannot save a meal, complete cooking or consume stock.
- Unsaved example kitchen names and proposed freezer/compartment names use
  the active language. Typed pantry defaults use their existing stable IDs
  and translated labels. User-defined names and persisted identities are
  never rewritten for another viewer's language.
- Hide the guide on the dashboard or reopen it under Settings. Restart resets
  only the device-local checklist, not pantry, location, recipe or other data.
  After all steps are resolved, the dashboard card disappears and Settings
  retains the summary and restart option.

The unit tests in `tests/unit/onboarding-progress.test.js` validate progress
and scope isolation. `tests/integration/onboarding.test.jsx` and
`tests/integration/onboarding-cloud.test.jsx` exercise the real UI with local
fixtures and a mocked Supabase client, including missing/failed membership
lookup, create and join, successful/failed saves and stale callbacks. The
normalized-manual-stock integration test checks the v2 success callback.
`e2e/local-onboarding.spec.js` exercises the browser flows in all three
languages at desktop and narrow mobile widths. A hosted isolated cloud
smoke test remains a separate follow-up; no production data is needed or
authorized by this implementation.
