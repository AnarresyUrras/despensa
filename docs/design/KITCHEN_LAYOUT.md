# Interactive kitchen layout (UX-05B / #96)

The kitchen view is a front elevation of one or more walls. It uses existing category IDs to project pantry stock without creating or changing inventory records. The same product list and actions are expanded for a mapped selection alongside the plan on desktop and directly below on mobile, with an explicit all-locations action for unmapped locations. Search matches are marked by a dashed outline and per-wall counts independently of the selected cabinet. The example is illustrative, never automatically saved or mapped.

## Editing

- Start from a private draft. A first-time editor starts with one empty, selected 24 × 14 wall (Küchenwand 1) and the furniture catalog ready to use. Existing layouts, including intentionally empty layouts, reopen unchanged. The example furniture is not copied into the draft. Drag the furniture body to move it; drag its diagonal corner grip to resize. No mode switch is needed. Invalid geometry is rejected, not silently clamped.
- The UX-05C (#122) catalog inserts any of the eleven presets into free space in the current draft. Storage and reference elements share one drawing component with the editor and read-only view.
- Edit names, types and category mappings using accessible native controls; select colors from the named app palette. Existing custom colors remain available until explicitly changed. Numeric position and dimensions are available in a collapsed precision section as a keyboard alternative. Removing furniture changes only the plan.
- Use Save or Cancel for the entire draft. See [persistence and deployment prerequisites](KITCHEN_LAYOUT_PERSISTENCE.md) for conflict, authorization and recovery behavior.

## Responsive and accessible presentation

The plan preserves the wall aspect ratio; very tall walls are constrained by available viewport height. Wall selection scrolls horizontally within its own strip on narrow screens. Editor and wall actions use named icon buttons on mobile; text labels remain on desktop. A compact native cabinet selector provides a full-size, keyboard-accessible alternative to small furniture drawing controls without a separate furniture list. Numeric editing remains available when a small resize grip is impractical. User-defined furniture colors use the higher-contrast black or white label. Focus moves to the editor heading on entry.

The editor groups the canvas and catalog together, with a separate properties pane beside them when the available editor width is at least 820 CSS pixels. A valid pointer release selects the corresponding furniture row without opening a blocking form; the edit button remains the keyboard alternative. On narrow screens the properties pane follows the catalog.

## Manual validation before release

Use fictional local data or a dedicated test household. Check 320, 390, 768 and desktop widths with wide/tall walls, long names and several walls; verify no page overflow, focus visibility, scroll and touch interaction, matching overlay coordinates and color readability. Test moving and resizing with mouse and touch, invalid collisions, cancellation, keyboard numeric editing, search across walls, empty/unmapped locations, draft preservation after failed saves, and inventory invariants. Test two-device save/reload and conflicts according to the persistence document. These checks and SQL execution must be recorded before merging; static tests alone do not establish deployment readiness.

For UX-05C, also verify all eleven catalog entries, automatic insertion, wall-full feedback, the shared furniture silhouettes and app swatches, preservation of old custom colors, selection after inserting or moving furniture, and the properties pane at both narrow and wide editor widths. This presentation-only change does not require a migration.

The refined furniture artwork uses inline SVG paint servers scoped to each drawing and a CSS wall background. No external images, additional dependencies, or persisted fields are required. The catalog and editor reuse the same furniture illustrations; the editor retains its precision grid. Existing type identifiers remain unchanged, including the oven preset. A washing machine requires a separately supported type rather than inferring the appliance from a custom name.

## Desktop kitchen workspace (UX-05E / #150)

At desktop widths, Meine Küche is a dedicated view next to Bestand and Bewegungen. Wall selection and layout editing share a toolbar. The active elevation uses its original aspect ratio and fits the available viewport height; the selected cabinet name, assignment and existing inventory product cards occupy the adjacent column. There is no separate furniture list or independently scrollable product panel. When no cabinet is selected, guidance and the all-locations action remain available; an unmapped cabinet exposes assignment controls without pretending unrelated products belong to it. The stock tree stays mounted, using the same responsive grid, actions, filters, and editor state as Bestand. On mobile the selected cabinet follows the elevation directly. The product search and filters share the existing desktop view-switch row, above the layout-edit button and independently of the cupboard panel scroll position. The smaller mobile viewport retains the original toggle and compact cabinet selector. Existing layout editing and persistence contracts are unchanged.

The local Playwright regression covers 1280 × 720 and 1893 × 881 desktop viewports and the mobile cabinet selector. Check very short windows, long wall names and large inventories manually; an exceptionally short viewport or active entry form may still require page scrolling to keep controls accessible.

## Direct storage assignment and furniture names (UX-05F / #159)

Selecting a cabinet from either the drawing or the compact selector keeps the existing location-filter behavior. For a saved layout, choose **Lagerort zuordnen** (or **Zuordnung ändern** / **Zuordnung aufheben**). The choices show the existing storage location names and product counts, with unmapped choices first. If another cabinet already references a location, its full display name is shown; the existing shared reference is retained. The example preview cannot be mapped, and decorative or non-storage furniture never offers this action.

Confirming changes only the selected furniture's `locationId` in a cloned current layout. The same guarded save coordinator checks the expected layout and uses the existing checked v2 RPC; no schema change, inventory transfer, renamed storage location or geometry mutation. Cancel writes nothing. A stale snapshot is rejected; reopen the assignment after the latest layout has loaded. The selected wall stays active, the selected cabinet's location filter follows its mapping, other filters remain unchanged, and focus returns to the drawing/selector control.

All existing furniture uses the current wall as a display-only prefix (for example `Puzzle wand – Unterschrank 2`), in the elevation, list, editor names/actions and mapped location selector. Saved wall, furniture and Lagerort names and IDs remain independent; edit inputs still edit the raw name. A wall rename updates derived names without rewriting furniture or stock records. The regression matrix exercises duplicate cabinet names across walls, assignment/reassignment/unlink/cancel, stock invariants, actual household sync/reload and outsider isolation on both desktop and simulated mobile.

When a linked cabinet is selected, the existing expanded location card and product controls come first; assignment management follows the products. The cabinet heading is shown separately only when the storage location heading differs or is filtered out, avoiding repeated names and stock counts.
