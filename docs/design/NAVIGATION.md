# Responsive navigation and information architecture

## Shell

Desktop (>=1200 CSS px): persistent 232 px sidebar, optional 72 px collapsed rail, fluid content with a readable width per task rather than a single narrow global maximum. Tablet (768–1199): compact rail or drawer depending on available space; mobile (<768): fixed bottom navigation with safe-area padding and content clearance. These are starting breakpoints, not device detection; verify at boundaries and zoom. Do not hide navigation or actions at 320 px.

Desktop groups: Haushalt — Übersicht, Vorrat, Gefrierschrank; Einkauf & Finanzen — Einkaufsliste, Angebote, Ausgaben; Planung — Essensplan, Rezepte; Einstellungen at bottom. Future Haustiere only after #32. Mobile tabs: Übersicht (short label Home in concept), Vorrat, TK, Einkauf, Mehr. Mehr provides remaining destinations, settings and future features when available. Accessible names use full German labels. Keep current route/view behavior, preserve applicable search/filter state, show active destination and use history/back consistently. Standalone Essensplan/Rezepte are target concepts; do not expose dead routes or expand feature scope prematurely. Keep access through current dashboard until ready.

Header: brand, compact sync state, settings/account entry. Preserve sign-out, session and household controls; show invitation code only on authorized household-management view, reveal/copy deliberately. No personal name required for greeting. Do not fake a synchronized state.

## Dashboard

Today panel, four navigable summary cards, quick actions (Kassenbon, Einlagern, Kochen), compact next-ten-days planner, two weekly cooking slots, expiry/minimum-stock alerts and shopping preview. Keep automatic suggestions, plan edits/removal, reservation and deduction semantics, recipe ingredient and cooking workflows. Show real warnings before nonurgent content. A compact horizontal plan must offer full ten-day access and meaningful day/meal labels; avoid inaccessible overflow. Desktop two-column layout, mobile logical task order.

## Feature layouts

Pantry: list, cards and (after #96) kitchen view. Search across locations; collapsed sections reveal contents. Keep unassigned items accessible. Kitchen front elevations and editor may represent multiple walls, with selection and search highlighting. See #96 for mapping and persistence requirements. Freezer: stock, locations and movements; preserve existing layout editor. Offers: catalog and retailer comparison, accessible detail on mobile. Shopping: compact rows, progress, add and receipt scan. Expenses: summary, history, labeled chart and add dialog. Preserve all existing workflows and permissions; no new backend behavior in shell work.
