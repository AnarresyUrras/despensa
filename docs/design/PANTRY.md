# Pantry experience (UX-05 / #102)

## Layout and interaction

- All pantry locations, including newly created locations and pet supplies, start collapsed. Search, filters and active inventory edits reveal the necessary content. Clearing filters restores manually expanded locations.

- `InventoryView` owns pantry presentation. The existing Bestand/Bewegungen switch and movement history remain available. Barcode entry and manual entry retain their existing callbacks; the scan review shows a storage-location selector only for a newly recognized product. An existing barcode increases stock at its existing location rather than moving the product.
- Locations use existing category IDs and names. Each location has an accessible heading, product count and disclosure control. The virtual `Sonstige` section includes products whose stored location has no matching category; it cannot be deleted as a category. Empty locations are retained when not excluded by search or status.
- List and card modes are layout variants of the same keyed product rendering. Quantities retain their closed/opened distinction and unit. Consumption, edit and delete use existing guarded operations. The action disclosure supports Escape and outside dismissal. Minimum-stock and expiry indicators use existing calculation rules, text and semantic colors.
- Search and filters change only a presentation projection. Location, status and case-insensitive name search combine; clearing the location/status filters preserves the search text. Filtering reveals matching locations; an active editor remains mounted even if it is excluded by a filter. Clearing filters restores the prior collapse state.
- The workspace adapts to available content width, not the physical device alone. The narrow layout keeps a single product column, compact location headings and 44 CSS px touch controls. Cards flow into additional columns when space permits; the wider list layout aligns quantities alongside product details. Search and filters share a row on sufficiently wide workspaces. Long product/location names wrap. Keyboard focus remains visible. No separate mobile copy of the controls is rendered.

## Wide desktop stock workspace (UX-13 / #154)

When the desktop stock workspace has at least 1050 CSS px of available width, the inventory and action columns use an approximately 75/25 split. The inventory heading sits above the columns; the search and product-status filters start at the same top edge as the product-entry card. Barcode scanning and manual entry are stacked in that card, with storage-location creation below as a separate action. An open manual form spans both columns; a pending scan review and narrower workspaces use the single-column composition. The kitchen workspace and mobile entry layout retain their existing behavior.

The German pantry UI calls storage locations `Lagerort` rather than `Kategorie`, including creation, deletion and product entry/edit fields. The existing category IDs, names, storage contract, confirmation guards and kitchen furniture mapping remain unchanged. Browser regressions cover wide desktop alignment, constrained widths and mobile action placement; integration tests cover the original entry handlers and storage-location creation.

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

## Optional consumption rules (PET-01 / #32)

Manual entry, new barcode entry and product editing offer an opt-in consumption rule. A new product starts with the checkbox unchecked. Existing rules can be edited, paused or removed in the existing product editor; removal takes effect only when the product is saved. The rule and product share the inventory workflow transaction and operation ID (`consumptionRuleChange`), not separate client mutations. Ordinary edits and replenishment do not reset a rule. Existing barcodes only replenish their original product. A changed stock unit requires quantities and the restock threshold to be explicitly re-entered, with the old schedule paused by default.

Only products with a confirmed rule render an informational, initially collapsed disclosure. No separate save form is nested inside a product card. Rule changes require a connected cloud household; failed rule lookups do not imply absence, and ordinary product-only edits remain possible. Local/demo inventory cannot configure cloud rules. Read confirmed rules for mounted products and when cloud synchronization becomes available again; dedicated cross-device rule invalidation remains part of the synchronization phase of #32.

### Stock forecast

Active consumption rules show current stock (closed plus opened), average daily consumption, remaining calendar days, expected restock and depletion dates in the collapsed-by-default product disclosure. Use full scheduled events anchored to the configured start date, with the original day clamped for short months; the daily rate for a monthly rule is an average using 365.2425 / 12 days per month. A reached threshold or empty stock yields today's date. Forecasts are read-only and use the server's Europe/Berlin calendar. When processing is overdue, the cursor is ahead of the calendar, the connection is unavailable, or units differ, do not show projected dates as if the stock were reconciled. The current stock and rule are separate reads; realtime invalidation and scheduled processing remain separate PET-01 phases. Forecasts are refreshed on opening the disclosure. No shopping items or notifications are generated by displaying this information.

### Restock episodes (PET-01)

For an enabled rule with hints enabled and matching units, warn at or below its threshold or if the actual consumption schedule would empty the confirmed stock within seven calendar days (MVP decision). Evaluate only reconciled stock. The `inventory_restock_episodes` table stores a single active episode per product and household, retaining its ID when an early warning becomes a threshold warning. An adequate refill above the threshold and outside the warning window, pause, opt-out or rule removal resolves the episode; a small refill that remains within the warning window does not rearm it. A new shortage can then open a new episode. Household reconciliation uses the same private processing entry point intended for Cron. Email delivery and recipient-level state, the shopping-list action, automatic scheduling and cross-device invalidation are subsequent steps; this migration alone does not schedule any job or send mail.

### Add a restock request to the shopping list

A current threshold/early-warning hint offers an explicit `Auf die Einkaufsliste` action. A visible pending matching entry instead displays `Auf der Einkaufsliste`. The authenticated `add_restock_shopping_item` inventory workflow rechecks membership, rule revision, reconciled forecast and the current shopping list under the household lock. Replays use the existing inventory operation ledger. Preserve a matching manual/linked entry and its quantity, or reuse the existing derived requirement (restoring a dismissal on explicit request). If none exists, create one linked manual entry with one consumption interval's quantity as an editable starting amount. Adding a request does not change stock; confirming the purchase uses the existing atomic purchase workflow. The stored purchase unit is immutable and must still match the stock unit. Linked restock entries participate in existing check validation/invalidation. The shopping action is online-only; future changes to independently derived recipe/minimum requirements are not automatically merged into an already requested manual purchase.

Consumption rules use a single household-scoped, paginated read loop while the pantry is open. Refresh on return to the visible app, reconnect, confirmed stock changes, and every 30 seconds in the foreground. All reads use the existing membership SELECT policy; rule rows are not added to a Realtime publication. A failed refresh retains the last display as unconfirmed and disables rule writes and forecast actions until a successful refresh. A concurrent rule edit preserves the local draft and requires reopening the product editor; the server's revision check remains authoritative. No background processing or email delivery is performed by this read loop.
