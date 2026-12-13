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
