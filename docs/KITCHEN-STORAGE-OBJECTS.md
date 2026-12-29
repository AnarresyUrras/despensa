# Kitchen storage objects (#293)

The kitchen editor has a separate **Storage objects** preset group with a fruit bowl and a generic storage object. Both can be renamed, moved, resized and recolored with the existing editor. The kitchen wall prefix is retained. The generic preset supports arbitrary user-defined names (for example a bread basket).

After saving the plan, select the object, choose **Assign storage location**, then either select an existing location or use **Create storage location** and select the new location when it appears. Creation and assignment are explicitly separate operations: creating a location does not move stock or silently assign an existing location, and canceling a mapping does not delete a newly created location. Products can use the location through the normal pantry forms. Selecting a mapped object shows the existing stock cards beside the desktop plan or underneath it on mobile.

Object geometry uses the same bounded, collision-checked grid as furniture. Linking, changing or unlinking a location changes only the layout record; deleting the object does not delete its storage location or products. Existing location deletion guards still apply.

Install and verify additive migration `20270213_kitchen_storage_objects.sql` before deploying the client. It extends the existing legacy and normalized save RPC type allowlists without altering the layout schema, permissions, membership checks, operation replay, stale layout detection, geometry rules or stock data. No existing records are rewritten. Clients should reload the updated app before editing layouts with the new object types.

## Automatic locations (#295)

On a confirmed normalized kitchen save, new unassigned storage furniture and objects receive a storage location named with the wall prefix. Explicitly assigned objects keep the selected location. Duplicate names receive a distinct numeric suffix; existing locations are never silently reused. Canceling a draft creates nothing; existing unlinked objects never auto-create on later edits.

Use **Change assignment** to replace the generated location with an existing location. The old generated location is deleted only if its server-written creation receipt proves it belongs to that object, its original name and data have not changed, and neither current records nor historical operations reference it outside that object's own kitchen mapping. Earlier use, renaming, or sharing with another object keeps the location. Unlinking or deleting an object preserves its location.

The V2 workflow is atomic and serialized by the household lock; it delegates layout geometry and mapping validation to the unchanged kitchen save RPC. Durable operation receipts are protected from client writes and are not pruned by existing workflows. If creation provenance is missing, automatic deletion is disabled for that location. A future operation-retention policy must preserve this safety: either keep all location-use evidence or retire provenance before pruning it. Demo mode mirrors the workflow and permanently retires cleanup provenance on first observed use; connected legacy V1 retains its existing writer for compatibility.

Install and verify additive migration `20270214_kitchen_auto_locations.sql` before deploying the client. No existing records are rewritten. The prior save RPC remains available to older clients.
