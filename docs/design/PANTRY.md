# Pantry experience (UX-05 / #102)

## Layout and interaction

- `InventoryView` owns pantry presentation. The existing Bestand/Bewegungen switch and movement history remain available. Barcode entry and manual entry retain their existing callbacks; the scan review shows a storage-location selector only for a newly recognized product. An existing barcode increases stock at its existing location rather than moving the product.
- Locations use existing category IDs and names. Each location has an accessible heading, product count and disclosure control. The virtual `Sonstige` section includes products whose stored location has no matching category; it cannot be deleted as a category. Empty locations are retained when not excluded by search or status.
- List and card modes are layout variants of the same keyed product rendering. Quantities retain their closed/opened distinction and unit. Consumption, edit and delete use existing guarded operations. The action disclosure supports Escape and outside dismissal. Minimum-stock and expiry indicators use existing calculation rules, text and semantic colors.
- Search and filters change only a presentation projection. Location, status and case-insensitive name search combine; clearing the location/status filters preserves the search text. Filtering reveals matching locations; an active editor remains mounted even if it is excluded by a filter. Clearing filters restores the prior collapse state.
- The workspace adapts to available content width, not the physical device alone. The narrow layout keeps a single product column, compact location headings and 44 CSS px touch controls. Cards flow into additional columns when space permits; the wider list layout aligns quantities alongside product details. Search and filters share a row on sufficiently wide workspaces. Long product/location names wrap. Keyboard focus remains visible. No separate mobile copy of the controls is rendered.

## Narrow-screen polish

Below 768 CSS px the pantry uses a compact header with the movement-history action, shorter entry labels, an icon-only location creation and view selector, and a disclosure for location/status filters. The filter trigger shows the number of active filters even when the controls are collapsed. Location actions share one responsive disclosure: desktop retains the two original icon buttons; mobile shows a single trigger with explicit scan/delete labels. The location toggle remains independent. List rows use subtle separators instead of nested cards, with closed/open package icons and accessible state text. Non-default units and all warning indicators remain visible. Card mode retains distinct cards and stacks quantity controls where necessary. All existing mutation callbacks and confirmation guards remain unchanged. The presentation state does not persist to storage.

## Scope and invariants

Keep confirmed household data, existing location identifiers, authorization, offline/outbox and pending-operation guards unchanged. Presentation state is not persisted to household data. The kitchen editor, geometry, mappings and their persistence belong to #96 (UX-05B); pet-specific rules belong to #32. No database migration or new dependency is required.

## Verification checklist

Use fictional local/demo or isolated test-household data, never production inventory for destructive checks.

- At 320, 390, 768 and desktop viewport widths: check horizontal overflow, long names, readable quantities, 44 px controls, visible keyboard focus, list/card switching, expanded/collapsed locations and open action panels.
- Scan a new product, select a location, change quantity, save or discard. Scan an existing product and verify the original location is preserved. Exercise unknown-barcode manual fallback and existing form preservation.
- Combine search, location and status filters; verify empty and unmapped locations, reset behavior and active edit continuity. Verify no data writes occur for presentation-only actions.
- Verify separate closed/opened consumption, zero-quantity guards, edits, transfers through the existing edit workflow, deletion confirmation/cancellation, expiry/minimum-stock alerts, movement history, cloud synchronization and pending/offline behavior.
- Run all `ux05-pantry-*` tests and existing stock, navigation, atomic inventory and household isolation suites. Before merging, run the complete mandatory validation commands in CONTRIBUTING.md and CI; record actual results and responsive screenshots in the PR. Verify deployment after merge. Static layout checks are not a substitute for application smoke tests.
