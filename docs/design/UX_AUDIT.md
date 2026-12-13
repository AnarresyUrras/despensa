# UX audit — mobile and desktop

## Evidence and limits

Six mobile and six desktop screenshots supplied by the household user on 13 December 2026: overview, pantry, freezer, offers, shopping list and expenses. Source screenshots are not included because they expose private household details. Reviewed existing global styles, AppStyles and DashboardView from the repository during discovery. Visual inspection is not a usability study or full accessibility audit. Mobile offers capture was compressed; secondary tabs, auth, dialogs, offline/conflict states, settings, actual OCR review, keyboard and touch flows still need live verification. One household user's approval is recorded; second-user validation has not been independently observed.

| Area | Finding | Priority / target |
| --- | --- | --- |
| Shared shell | Desktop centered max-width layout leaves large margins; mobile horizontal nav clips destinations. Invite code visible in footer. | High: persistent sidebar / bottom nav; move invite management into settings, preserve access. |
| Overview | Ten tall empty planning cards push weekly cooking and warnings below fold; metrics have equal prominence. | High: compact ten-day planner, today's meal, quick actions and prioritized alerts. |
| Pantry | Repeated cards with small controls and inconsistent native button styles; location labels do not convey physical positions. | High: search and location grouping, list/card modes, clear consume/open actions; separate kitchen-map issue #96. |
| Freezer | Wide shallow images, scattered filters, crowded portion and edit controls. | Medium: gallery, consistent aspect ratio, clear portion counts, explicit age/location; retain layout and movement tabs. |
| Offers | Always-open add form, repeated retailer tables; mobile length excessive. | Medium: search-first catalog and selection/detail panel; mobile detail view; retain reference and unit prices, history and purchase action. |
| Shopping | Desktop checkbox and name far apart; mobile huge rows with controls wrapping awkwardly. | High: compact accessible list, progress, quantity and edit/delete affordances, receipt scan. |
| Expenses | Form and chart dominate; history below fold; desktop room unused. | Medium: summary, chart and store breakdown alongside history, add form on demand. |

## Validation gaps and next checks

Use the actual application with a fictional isolated household to validate add/consume/open, freezer movement and portions, planning including automatic deductions, ingredient-generated shopping, shopping quantity/check/remove, price observation and purchase, receipt review and manual entry. Check loading, empty, error, disabled, pending, offline, conflict, logout and household change. Check touch on a real phone and keyboard/screen-reader behavior, including focus when views switch. Do not infer functional behavior from static screenshots or prototype simulations.

## Approval

The user approved the visual direction, dashboard and shopping concepts, desktop shell, and v0.3 kitchen view/editor in the design conversation. This approves the direction, not implementation or production release. The remaining live validation must be tracked against the applicable acceptance criteria; no claim of second-user testing.
