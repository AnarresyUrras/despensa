# Accessibility and validation

Target WCAG 2.2 AA in implementation; no claim of conformance based on prototypes. Normal text contrast >=4.5:1, large text >=3:1, meaningful non-text controls and focus/boundary contrast >=3:1 where applicable. Aim for 44–48 CSS px for frequent touch actions (project usability goal, not the AA minimum). No color-only communication; label charts and statuses. Use visible focus, native semantics, meaningful names, logical tab order, live regions for relevant status, focus restore for dialogs and reduced motion. Ensure text resize, zoom/reflow, and safe-area clearance. Preserve browser zoom and avoid keyboard traps. Test German long labels and errors at narrow widths.

## Contrast calculations

Relative luminance: normalize sRGB channels; use c/12.92 for c <=0.04045, otherwise ((c+0.055)/1.055)^2.4; luminance = 0.2126R + 0.7152G + 0.0722B. Ratio = (lighter+0.05)/(darker+0.05). Calculations below validate token pairs only, not composited UI or every state.

| Pair | Ratio | Target | Result |
| --- | ---: | ---: | --- |
| Primary | 9.41:1 | 4.5:1 | Pass |
| Muted on cream | 4.95:1 | 4.5:1 | Pass |
| Pantry | 6.34:1 | 4.5:1 | Pass |
| Freezer | 5.67:1 | 4.5:1 | Pass |
| Shopping | 4.68:1 | 4.5:1 | Pass |
| Offers | 4.80:1 | 4.5:1 | Pass |
| Expenses | 5.57:1 | 4.5:1 | Pass |
| Cooking | 4.73:1 | 4.5:1 | Pass |
| Success | 6.46:1 | 4.5:1 | Pass |
| Warning | 5.63:1 | 4.5:1 | Pass |
| Error | 5.24:1 | 4.5:1 | Pass |
| Information | 5.67:1 | 4.5:1 | Pass |
| Control boundary on white | 3.68:1 | 3:1 | Pass |
| Control boundary on cream | 3.48:1 | 3:1 | Pass |
| Focus on cream | 7.22:1 | 3:1 | Pass |

The control boundary was darkened from #879789 to #7A897D for contrast on both white and cream. Decorative dividers need not be control boundaries. Verify focus against every adjacent surface, including dark primary buttons, and hover/pressed/error/disabled states separately.

## Release checks

At 320, 390, 768, 1024, 1200 and 1440 CSS px, and at zoom: no page-level horizontal overflow, no inaccessible clipped controls, navigation visible, forms usable, dialogs fit. On keyboard: Tab/Shift+Tab, Enter/Space, Escape, focus recovery and no traps. On real mobile: touch targets, scrolling, safe areas, orientation and drag alternatives. Verify screen reader labels, error association and status announcements; automated checks complement manual evaluation. Test existing application workflows with fictional data and run required repository checks. See [audit](UX_AUDIT.md) for known gaps.

## Prototype revalidation (13 December 2026)

After replacing private seed data and images, Playwright/Chromium completed 64 smoke checks: both initial pages plus eight application destinations at each of 320, 390, 768, 1024, 1200 and 1440 CSS px (60 checks); kitchen search highlight; kitchen edit/save/reload with simulated storage; shopping completion progress; quantity lower limit. No uncaught JavaScript errors or external requests were observed during these checks. The browser environment blocked local HTTP navigation, so HTML was loaded with `set_content` and localStorage simulated. These results do not establish actual browser persistence, native file opening, touch interactions, assistive-technology support or production behavior. The application's own CI suite was not run in this standalone environment; run the repository checks on the actual issue branch.

## Application sweep (UX-10 / #107, December 2026)

This is a browser-based accessibility review of the actual application, not a certification of WCAG conformance. All fixtures are fictional. No production household or storage is used.

### Reproduced defects and changes

- Chromium at 320 × 824, three occupied levels, one split recipe with a long German name and a planned reservation: the old grid was 256 CSS px wide but its scroll width was 292 (36 px clipped); the planned line was only 26 px wide and 96 px tall. The same fixture now wraps the third level to the next row, with both client and scroll width 256 px and a 106 × 16 px planned line. At 390 px the three levels fit side by side. The responsive grid maintains physical reading order, wraps to fewer columns as necessary and no longer adds a redundant scroll-only Tab stop. The map retains its separately labelled spatial scroll region for larger layouts, since wrapping a map would change its geometry.
- From the dashboard, focus the meal-plan edit button and press Space. The old overlay opened without a dialog role, focus fell onto the page body, and Escape did not dismiss it. The meal and cooking pickers now use a named native modal, put focus on the close button, prevent interaction with the background and restore focus after cancellation. Escape cannot bypass a pending save. Barcode entry uses the same modal semantics and retains camera cleanup and the existing manual fallback.
- The mobile Mehr disclosure already handled Space, Tab and Escape; the browser regression verifies that it closes and returns focus to the trigger. No duplicate event handler was introduced. Freezer disclosure actions and shopping toggles retain native Space/Enter behavior. Login and signup keyboard coverage is included in the real v2 account journey.
- Visible focus, meaningful selected state, dialog titles, labelled offer filters, authentication main landmarks and reduced-motion handling are kept independent of persistence or authorization. The preference is applied to older feature transitions as well.

### Actual rendered contrast

Ratios below use foreground and effective background colors from Chromium (WCAG relative luminance, rounded to two decimals). Normal text requires 4.5:1; large text and meaningful control boundaries/focus indicators require 3:1. The original theme token table above is not a substitute for checking actual element states.

- Footer on canvas: #818a80 / #f8f9f5 = **3.38:1** → #617064 / #f8f9f5 = **4.95:1**.
- Today's meal's portion count on selected card: #617064 / #dcebdd = **4.23:1** → #203d2e / #dcebdd = **9.60:1**. The warning color remains distinct (5.21:1 on that surface).
- Selected catalog product metadata: #617064 / #dcebdd = **4.23:1** → #203d2e / #dcebdd = **9.60:1**.
- Highlighted expense metric label and footnote: #617064 / #e3e9f3 = **4.29:1** → #425c83 / #e3e9f3 = **5.57:1**.
- Freezer planned quantity on white: #365f75 / #ffffff = **6.88:1**, unchanged; the problem there was reflow, not this color pair. Empty recipes no longer reduce the opacity of all text and controls.
- Root foreground/background: #203d2e / #f8f9f5 = **11.23:1**, unchanged. The reported HTML element is a surface, not a separate text label.

### Automated and manual review

- Real Chromium widths 320, 390, 768, 1024, 1200 and 1440: eight main navigation destinations (48 page-width observations), separately checked freezer inventory, map and movements. The new browser regressions assert wrapping, visible actions of at least 44 CSS px, computed contrast, control keyboard operation, modal focus and data preservation for both desktop and mobile device profiles.
- Lighthouse 13.9.1 accessibility snapshots on the fictional dashboard and freezer, mobile 320 × 824 and desktop 1440 × 824; dashboard 95 → **100/100**, freezer 96 → **100/100** in both form factors. The baseline failed contrast; after the corrections no automated accessibility failures remained. Snapshot mode checks the populated view, not a fresh empty navigation. Font network requests were blocked; Chromium's system font fallback was used.
- axe-core was run separately on the eight views at 320 and 1440 px with populated fictional pantry, catalog, meal-plan and expense data. All 16 final scans returned zero violations and zero incomplete rules; the 48 width observations had zero page-level overflow. The automated test is supplementary and does not prove accessibility in all interaction states.

Lighthouse's ten manual review items remain separate from its automated score:

1. Focusable controls — Tab/Shift+Tab and Space/Enter verified for representative navigation, planning, freezer and purchase-list tasks.
2. Interactive affordance — visible labels and icon button names checked in the affected flows; not every touch affordance on a physical device.
3. Logical Tab order — checked for the planning modal and mobile Mehr menu.
4. Visual order follows DOM — physical level order preserved as columns wrap.
5. Focus traps — native modal background isolation and Escape exercised; browser chrome can receive focus without exposing background controls.
6. Managed focus — initial close control and return to the opener verified for planning; Mehr restores focus.
7. Landmarks — main, navigation and named modal semantics reviewed, including authentication.
8. Offscreen content hidden — collapsed meal actions and closed mobile menu are not exposed as actionable controls.
9. Custom control labels — named disclosures, checkbox and pressed state tested in affected workflows.
10. Custom control roles — native buttons, checkboxes and dialog roles; custom chart and spatial-map semantics still need assistive-technology review on a device.

**Limitations:** no physical phone, OS-level screen reader (TalkBack, VoiceOver or NVDA), real camera or browser zoom hardware walkthrough was available in this environment. Chromium mobile device emulation, accessibility roles and automated checks are not a substitute. Keep those manual release checks explicit and do not claim WCAG AA certification. On a device, repeat login, navigation, freezer level/map, plan cancellation, shopping toggle, kitchen assignment and recipe selection using touch, keyboard where available, and a screen reader; note any focus, spoken-label or clipping defects. Full authenticated v2 CI remains a separate release gate.
