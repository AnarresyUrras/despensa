# Recipe library (#234)

Recipes have a dedicated navigation destination on desktop and mobile. The
desktop split layout contains a searchable, sortable list and selected recipe
detail. On a narrow viewport the list and details are separate views with an
explicit back button. Existing recipe photos are displayed when the household
attachment is available; otherwise the category icon is shown.

The list uses existing meal/recipe records, including recipes with no stored
portions. Raw freezer ingredients are not recipes. Existing category values
are retained in storage and rendered using the active locale. No demo recipe
is inserted into a real household as part of this feature.

Creation, editing and PDF import reuse the existing recipe editor and review
workflow; browsing and editing recipe metadata do not consume ingredients,
alter freezer counts, or write stock movements. Starting cooking and planning
use the existing cooking workflow. A recipe with stored portions must use a
planned cooking slot.

Deletion is available locally and for active normalized v2 households only,
and is blocked if the recipe has portions, split freezer locations, or current
or historical plan/cook references. Legacy cloud deletion remains unavailable
because the old RPC does not atomically check all these dependencies.

## Freezer shortcuts (#105)

Frozen meal cards show the name, photo when available, freezing date and
portion information. Expanding the three-dot control exposes storage and
portion actions and an **Open recipe** button. It selects the existing meal
ID in the recipe library, independently of list order or duplicate names.
Raw freezer ingredients have no recipe shortcut. Instructions, notes,
ingredients, external links and PDFs belong in the detail view. Expanding
one card must not stretch its neighbors.

Cooking a planned recipe updates the existing meal's portions. It does not
create a second recipe or copy attachments. Creating a new preparation is a
separate action. This navigation change needs no database migration.

## Deployment

Deploy and verify `20270114_normalized_recipe_library.sql` before enabling
the application update for normalized cloud households. The new authenticated
RPC enforces household membership, v2 write authorization, optimistic snapshot
checks, an operation replay ledger and metadata-only writes. It does not change
the schema of stored meals or migrate historical recipe data. Existing files
are retained; attachment cleanup is a separate concern. Cloud file uploads and
v2 mutations use the existing durable outbox. The onboarding (#142) should
link to this view after the recipe library is integrated; the onboarding draft
is not changed by this ticket.
