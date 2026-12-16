# Application shell implementation (UX-02)

Issue: #99. This document describes the shared UI implementation, not the feature redesigns in later roadmap issues. See [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md), [NAVIGATION.md](NAVIGATION.md), [ACCESSIBILITY.md](ACCESSIBILITY.md) and [REDESIGN_ROADMAP.md](REDESIGN_ROADMAP.md).

## Styles and primitives

- `src/styles/design-tokens.css`: light-theme semantic colors, section accents, typography, spacing, radii, touch targets, motion and sidebar dimensions.
- `src/styles/shared-ui.css`: compatibility bridge for existing shared class names, reusable control styles and responsive shell rules. `src/main.jsx` imports these after `src/styles.css`. Feature-specific styles remain under their current ownership until their roadmap phase.
- `src/components/ui/Button.jsx`: reusable native `Button` and `IconButton`, explicit submit behavior, named icon-only actions and pending/disabled states.
- `src/components/ui/FormField.jsx`: labeled native fields with unique IDs, optional hints and error association. Keep input values and validation in the owning feature. `EditForm` retains its existing `renderField(key, values, setValues)` contract; the third argument updates the whole state object.
- `src/components/ui/SyncStatus.jsx` and `syncStatus.js`: presentation derived from actual state and browser connectivity, not an independent write or retry mechanism.

## Responsive navigation

`AppNavigation` in `src/components/layout/AppShell.jsx` uses one destination tree: overview, pantry, freezer, shopping, offers, expenses and settings. Existing navigation callbacks and operation guards stay in `App.jsx`. At widths below 768 CSS px, primary destinations and More use a fixed bottom bar; the remaining destinations appear in its disclosure panel. At 768–1199 px, use a compact 72 px rail; from 1200 px, use a 232 px sidebar that can collapse to 72 px. Desktop and compact-rail destination rows have a minimum height of 52 CSS px, with 16 CSS px labels and 22 CSS px icons (UX-13 / #154); the mobile bottom navigation retains its existing dimensions. The collapse preference is session UI state, not persisted. The header displays the wordmark consistently; final brand and PWA assets belong to #109.

Destinations have full accessible names and only the active page receives `aria-current="page"`. More may be visually highlighted when it is open or a secondary destination is active, without claiming to be another current page. The disclosure closes after selection, Escape, an outside pointer action or a breakpoint change. Maintain focus visibility and bottom clearance for short and long pages. The sidebar, footer and header must remain usable with keyboard navigation and long German labels.

## Household and synchronization

The existing household setup and reset workflow is retained. The invitation code is no longer rendered in the footer. `HouseholdSettings` exposes it to the active signed-in household through a deliberate reveal action and a clipboard action, with manual copy fallback guidance. The UI restriction does not replace existing backend authorization. Never include a real invitation code in screenshots, tests or documentation.

The header distinguishes confirmed, connecting, pending, offline and error states, including storage errors. Realtime connection loss or a browser offline event invalidates the displayed confirmation; a new complete cloud load is required to confirm a fresh snapshot. An interruption notice directs the user to finish drafts and review pending operations before signing out and in again through the existing guarded session flow. No automatic reload is introduced, because a cloud reload resets household UI drafts. The indicator does not change write authorization, outbox reconciliation or retry semantics. The existing notices and queue review remain the source of detailed recovery actions.

## Validation and boundaries

Permanent tests cover token contrast, shared primitives, navigation, household settings, sync status and existing workflows. The live application must also be checked at 320, 390, 768, 1024, 1200 and 1440 CSS px, with keyboard focus, disclosure interaction, short-page scrolling, mobile safe areas and long status text. Screenshots alone do not establish accessibility conformance or prove data integrity. Record actual test, lint, lint-contract, module-boundary, build and deployment results in the PR rather than assuming success.

UX-03 (#100) owns colored dashboard cards, compact planning and dashboard layout. UX-05B (#96) owns interactive kitchen storage mapping. Existing feature-specific dialogs and forms are migrated incrementally in their owning issues; this shell does not introduce a parallel modal framework. No database migration or new runtime dependency is required by these presentation changes.
