# Dashboard implementation (UX-03)

Issue: #100. Based on the approved UX-01 design and the shared UX-02 shell.

## Composition

The overview is owned by `src/features/dashboard/DashboardView.jsx`. `dashboard.css` scopes its presentation to the overview. The four summary buttons use the semantic pantry, freezer, offers and shopping tokens; they remain native buttons with real counts and existing navigation guards. TodayMeal reads the first date of the current ten-day plan and its real recipe/photo reference. It opens the existing picker, not a second plan editor, and shares the dashboard action guard while another picker or scanner is open. Without a resolved photo URL, the panel uses a compact text layout and a decorative icon instead of reserving an image area.

QuickActions opens the existing receipt capture and stock form or the first free weekly cooking slot. With all slots occupied, it focuses the cooking heading without overwriting an entry. DashboardAlerts consumes existing expiry and minimum-stock calculations. ShoppingPreview is read-only and shows up to five open items and the exact remaining count. Existing savings guidance remains available.

The planning views retain all ten dates, two weekly cooking slots, automatic suggestions, plan edits, ingredient availability, cooking and recipe links. Feature-owned CSS is in `meal-plan.css` and `cooking.css`. Existing mutation, household, offline, receipt and synchronization rules remain authoritative. The planning fieldset remains disabled during blocked edits; independent navigation retains its own guard.

## Responsive layout

The overview uses a fluid, bounded container (maximum 1440 CSS px), aligned to the same leading content edge as the pantry workspace (UX-13 / #154). At 880 CSS px of available overview width, planning and cooking occupy the larger left column; alerts, shopping and the savings tip stack on the right. At narrower widths the sections follow DOM order: today, summary, quick actions, alerts, meal planning, weekly cooking, shopping, savings tip. This preserves actionable alerts before planning in sequential keyboard and mobile reading order. Four summary cards and three quick actions appear in rows only when sufficient content width is available. Summary cards use shared row tracks in browsers supporting CSS subgrid, aligning counts when labels wrap; other browsers retain the flex layout. The ten-day calendar uses one, two, three or five columns depending on its own container width. The sidebar can change available width without a separate dashboard state or viewport-dependent JavaScript.

## Boundaries and verification

Do not create duplicate inventory or planning operations, new notification infrastructure, shopping completion controls, recipe-import logic or cooking mode in this issue. Those belong to their respective roadmap issues. No new dependency or database migration is needed. Use fictional fixtures; never export real household data or signed recipe asset URLs to tests or docs.

Run the full test suite, lint, lint contract, module-boundary audit and production build. Validate live mobile and desktop at 320, 390, 768, 1024, 1200 and 1440 CSS px, including sidebar collapse, empty/filled plans, long labels, keyboard focus, all summary and quick actions, and blocked states. Record actual results in the PR and verify the deployed application after merge. Static CSS checks supplement but do not replace these checks.

## Compact mobile meal plan rows (#150)

On mobile viewports, each planned day uses three aligned columns: date and today badge, existing meal image and details, and icon-only edit/remove actions with the original accessible names and 44 CSS px touch targets. Long recipe names wrap inside the information column. The single next-free-day action spans the remaining columns. The desktop container-query layout and plan operations remain unchanged. The deduction notice still identifies the freezer and midnight deduction time. Browser regressions exercise 320 and 393 CSS px mobile widths and the labeled desktop edit action.
