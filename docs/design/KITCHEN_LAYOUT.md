# Interactive kitchen layout (UX-05B / #96)

The kitchen view is a front elevation of one or more walls. It uses existing category IDs to project pantry stock without creating or changing inventory records. The same product list and actions remain available below the plan, including unmapped locations. Search matches are marked by a dashed outline and per-wall counts independently of the selected cabinet. The example is illustrative, never automatically saved or mapped.

## Editing

- Start from a private draft; add walls, then add furniture in a free grid position. Drag the furniture body to move it; drag its diagonal corner grip to resize. No mode switch is needed. Invalid geometry is rejected, not silently clamped.
- Edit names, types, colors and category mappings using existing accessible native controls. Numeric position and dimensions are available in a collapsed precision section as a keyboard alternative. Removing furniture changes only the plan.
- Use Save or Cancel for the entire draft. See [persistence and deployment prerequisites](KITCHEN_LAYOUT_PERSISTENCE.md) for conflict, authorization and recovery behavior.

## Responsive and accessible presentation

The plan preserves the wall aspect ratio; very tall walls are constrained by available viewport height. Wall selection scrolls horizontally within its own strip on narrow screens. Editor and wall actions use named icon buttons on mobile; text labels remain on desktop. The list alternative provides full-size named controls for small mapped furniture. Numeric editing remains available when a small resize grip is impractical. User-defined furniture colors use the higher-contrast black or white label. Focus moves to the editor heading on entry.

## Manual validation before release

Use fictional local data or a dedicated test household. Check 320, 390, 768 and desktop widths with wide/tall walls, long names and several walls; verify no page overflow, focus visibility, scroll and touch interaction, matching overlay coordinates and color readability. Test moving and resizing with mouse and touch, invalid collisions, cancellation, keyboard numeric editing, search across walls, empty/unmapped locations, draft preservation after failed saves, and inventory invariants. Test two-device save/reload and conflicts according to the persistence document. These checks and SQL execution must be recorded before merging; static tests alone do not establish deployment readiness.
