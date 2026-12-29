# Kitchen storage objects (#293)

The kitchen editor has a separate **Storage objects** preset group with a fruit bowl and a generic storage object. Both can be renamed, moved, resized and recolored with the existing editor. The kitchen wall prefix is retained. The generic preset supports arbitrary user-defined names (for example a bread basket).

After saving the plan, select the object, choose **Assign storage location**, then either select an existing location or use **Create storage location** and select the new location when it appears. Creation and assignment are explicitly separate operations: creating a location does not move stock or silently assign an existing location, and canceling a mapping does not delete a newly created location. Products can use the location through the normal pantry forms. Selecting a mapped object shows the existing stock cards beside the desktop plan or underneath it on mobile.

Object geometry uses the same bounded, collision-checked grid as furniture. Linking, changing or unlinking a location changes only the layout record; deleting the object does not delete its storage location or products. Existing location deletion guards still apply.

Install and verify additive migration `20270213_kitchen_storage_objects.sql` before deploying the client. It extends the existing legacy and normalized save RPC type allowlists without altering the layout schema, permissions, membership checks, operation replay, stale layout detection, geometry rules or stock data. No existing records are rewritten. Clients should reload the updated app before editing layouts with the new object types.
