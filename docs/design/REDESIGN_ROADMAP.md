# Redesign roadmap

Approved direction; implementation proposals are not yet all GitHub issues. Each approved issue uses one branch and one PR. Priorities are provisional. Do not close incomplete work or merge without explicit authorization.

| ID | Scope | Dependency / coordination |
| --- | --- | --- |
| UX-01 (#95) | Audit, design specification, privacy-safe prototypes, validation | Current design-only issue |
| UX-02 | Shared tokens/primitives and responsive shell | #95; preserve all existing routes and guards |
| UX-03 | Dashboard and compact planning | UX-02; #74/#76/#78 coordination |
| UX-04 | Shopping list experience | UX-02; #75 and existing receipt workflow (#94 closed) |
| UX-05 | Pantry list/cards, location grouping, search | UX-02; #32 coordination |
| UX-05B (#96) | Customizable 2D kitchen editor and storage mapping | #95, coordinate UX-05; reuse freezer layout where justified |
| UX-06 | Freezer stock/layout experience | UX-02; preserve movement and geometry behavior |
| UX-07 | Offers and expenses | UX-02; #75/#77 coordination |
| UX-08 | Recipes and cooking | UX-02; #74/#76/#78 coordination |
| UX-09 | Notifications and feedback | UX-02; #73 coordination; no duplicate notification engine |
| UX-10 | Cross-feature accessibility and usability verification | Rolling checks in all preceding issues; final sweep |
| UX-11 | Dark mode | Stable semantic tokens and core screens |
| UX-12 | Branding, app icon and PWA assets | Agreed brand; verify manifest and install behavior |

## Scope and delivery

Do not duplicate functional backlog. #94 is closed as verified on 13 December 2026. Preserve receipt scanning/review and existing business rules. #96 separately owns the kitchen layout data model, stable location mappings, synchronization and geometry invariants; prototype furniture edits are not inventory transfers. Accessibility begins in UX-02, not just UX-10. Branding in current prototype is a concept, not a final icon decision. Every implementation PR includes relevant tests and responsive verification, privacy checks and applicable deployment verification. Documentation-only #95 introduces no application bundle, database or production changes.
