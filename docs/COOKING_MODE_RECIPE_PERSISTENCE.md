# Structured recipe persistence (RECIPE-02)

Recipe yield (`recipeServings`: positive safe integer or null), ordered steps
(`recipeSteps`: string array), and culinary ingredients (`recipeIngredients`:
objects with `name`, `qty` as positive number/nonblank text/null, and `unit`)
are optional metadata on existing meal records. These fields do not replace
`ingredients`, `portions`, `small`, source links, notes, or attachments. Missing
fields in legacy records remain missing until explicitly edited.

## Deployment prerequisite

Apply `supabase/migrations/20261214_structured_recipe_details.sql` after the
existing freezer and kitchen migrations on a dedicated test database first.
Run `supabase/tests/structured_recipe_persistence.sql` using a test auth user
and a privileged SQL runner. It creates fictional households, checks the
existing authenticated RPCs and rolls back all fixtures. Do not run these tests
against production. The migration is transactional and deliberately rejects an
unexpected installed inventory workflow definition. Do not bypass this check.

The cloud editor is enabled by default. Apply and verify the migration before
building or deploying this version against a cloud database. Set
`VITE_STRUCTURED_RECIPE_EDITING=false` at Vite startup/build to disable cloud
editing if the migration has not yet been applied or rollout must be paused.
Demo mode remains available. A production migration and deployment require
separate authorization.

The existing edit RPC compares the original editor snapshot, including the
new fields, with the confirmed record. Missing recipe yield compares as null;
missing ingredient/step lists compare as empty arrays. All writes still use
the existing household authorization, operation ledger and inventory workflow.
A database trigger validates new/changed metadata on all meal write paths;
no existing data is rewritten. No new table, RLS policy, grants or direct
inventory write path is introduced. Test malformed data, concurrent edits,
attachment preservation, generic recipe creation and zero inventory effects.

## Ownership

The shared recipe metadata editor and persistence contract belong to RECIPE-02
(#76). COOK-01 (#78) will consume the approved structured fields. This change
also supports automatic extraction from standardized text-based PDFs and
explicit review. Replacing an accepted PDF discards its extracted text and
structured fields; a manually entered title is retained. Changing the recipe
yield rescales supported culinary quantities, not inventory package counts.
Unknown amounts remain editable. Cooking mode and confirmed stock deduction
belong to #78.
Do not apply the same SQL migration twice to an already migrated test database.
