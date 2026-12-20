# Redesign roadmap

The issue state in this reference was checked on 2026-12-20 against the
[DOC-01 baseline](../PROJECT_BASELINE.md). GitHub is authoritative for subsequent
status changes. This document does not modify issue states or project fields.
Closed items below are delivered milestones, not a claim that related follow-ups
are finished.

## Approved delivery order

1. **Browser test foundation:** [#138](https://github.com/AnarresyUrras/despensa/issues/138) is closed. Separate local and isolated cloud journeys now exist.
2. **Documentation and dependency baseline:** [#139](https://github.com/AnarresyUrras/despensa/issues/139) is open. Review this baseline before starting the translation work.
3. **Internationalization foundation:** [#140](https://github.com/AnarresyUrras/despensa/issues/140) is open. Start with [#165: translation infrastructure](https://github.com/AnarresyUrras/despensa/issues/165), then [#166: locale-aware formatting](https://github.com/AnarresyUrras/despensa/issues/166). Extract feature strings in the existing child issues [#167](https://github.com/AnarresyUrras/despensa/issues/167) through [#177](https://github.com/AnarresyUrras/despensa/issues/177); preserve domain identifiers and household-scoped data. Locale selection and persistence are [#178](https://github.com/AnarresyUrras/despensa/issues/178); verify behavior in [#179](https://github.com/AnarresyUrras/despensa/issues/179). Avoid overlapping feature migrations until the relevant changes are merged.
4. **Spanish and English:** [#141](https://github.com/AnarresyUrras/despensa/issues/141) is open and depends on #140 and #138. Coordinate actual language packs with [#180: Spanish](https://github.com/AnarresyUrras/despensa/issues/180) and [#181: English](https://github.com/AnarresyUrras/despensa/issues/181); do not duplicate them. German fallback and language-independent records must keep working.
5. **Guided onboarding:** [#142](https://github.com/AnarresyUrras/despensa/issues/142) is open. It depends on #138, #140 and #141; use existing create/join and inventory actions without automatic seeding or mandatory tours.
6. **Cross-feature accessibility:** [#107](https://github.com/AnarresyUrras/despensa/issues/107) is open. Keep keyboard, focus, touch and responsive checks in every change; this is the cross-feature verification pass.
7. **Brand, app icon and PWA assets:** [#109](https://github.com/AnarresyUrras/despensa/issues/109) is closed; Squiroo branding already shipped. Preserve this dependency milestone without reopening it solely to match the planned order.
8. **Semantic dark mode:** [#108](https://github.com/AnarresyUrras/despensa/issues/108) is open. Keep it after semantic tokens, core flows and the preceding accessibility pass.

The active purchase/storage work is tracked independently in [#143](https://github.com/AnarresyUrras/despensa/issues/143). The reviewed v1 workflows and the eventual v2 cutover are separate; an I18N change must not migrate or rewrite household data. Other backlog items not selected in this sequence are deferred, not cancelled. Follow one issue, one branch and one PR.

## Original design tracks and current issue links

| Track | Current issue | Scope / coordination |
| --- | --- | --- |
| UX-01 | [#95](https://github.com/AnarresyUrras/despensa/issues/95) · closed | UX audit, prototypes and design system |
| UX-02 | [#99](https://github.com/AnarresyUrras/despensa/issues/99) · closed | Shared UI and app shell |
| UX-03 | [#100](https://github.com/AnarresyUrras/despensa/issues/100) · closed | Dashboard and compact planning |
| UX-04 | [#101](https://github.com/AnarresyUrras/despensa/issues/101) · closed | Shopping UI; preserve receipt review and procurement decisions |
| UX-05 | [#102](https://github.com/AnarresyUrras/despensa/issues/102) · closed | Pantry views and storage locations |
| UX-05B | [#96](https://github.com/AnarresyUrras/despensa/issues/96) · closed | 2D kitchen editor and storage mappings |
| UX-06 | [#103](https://github.com/AnarresyUrras/despensa/issues/103) · closed | Freezer layout and inventory. Measured-ingredient follow-ups [#184](https://github.com/AnarresyUrras/despensa/issues/184) and [#186](https://github.com/AnarresyUrras/despensa/issues/186) are also closed. |
| UX-07 | [#104](https://github.com/AnarresyUrras/despensa/issues/104) · closed | Offers and expenses |
| UX-08 | [#105](https://github.com/AnarresyUrras/despensa/issues/105) · open | Remaining recipe/cooking experience, coordinating existing workflows |
| UX-09 | [#106](https://github.com/AnarresyUrras/despensa/issues/106) · open | Notifications and feedback patterns, not a duplicate notification engine |
| UX-10 | [#107](https://github.com/AnarresyUrras/despensa/issues/107) · open | Accessibility verification |
| UX-11 | [#108](https://github.com/AnarresyUrras/despensa/issues/108) · open | Semantic dark mode |
| UX-12 | [#109](https://github.com/AnarresyUrras/despensa/issues/109) · closed | Squiroo brand, icons and PWA install metadata |

Do not duplicate the functional backlog. Preserve household isolation, stock
quantities and deployed receipt workflows. Prototype furniture movement is not
an inventory transfer. Every implementation PR includes appropriate tests,
responsive and privacy checks, and applicable deployment verification.
