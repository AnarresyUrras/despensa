# Frozen ingredients and ready meals

In TK, use **Eintrag in TK → Zutat** to label a portion-based ingredient
without changing its quantity, size or placement. Existing unclassified
entries continue to count as ready meals until explicitly relabelled.
A planned meal must be removed from cooking and meal plans before it can
be relabelled. Ingredients remain available in the freezer inventory.

Only portions of ready meals contribute to the dashboard's freezer meal
count. The plan picker and automatic meal suggestions exclude ingredient
entries. The marker is retained by the normalized v2 transformation and
its dashboard reads it, but editing the marker currently requires the
v1 registry workflow.

The recipe stock picker searches stock products in both pantry and freezer
locations. The designation **Zutat** on a portion-based TK entry does not
supply a package size or weight; it does not convert it to stock for recipes.

## Deployment

Install `20261227_freezer_item_type.sql` before publishing the frontend
with the classification control. The migration extends guarded meal
editing and adds a field-value constraint; it does not relabel or move
existing items. Verify it on an isolated project with
`supabase/tests/freezer_item_type.sql` before any authorized production
change. Do not execute test fixtures in production.
