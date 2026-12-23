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

## Inventory-based recommendations (#74)

The recipe library has an optional **What can I cook?** view. Leave servings
blank to use each recipe's saved servings, or supply a positive integer to
preview another yield. If the original serving count is missing, original
quantities remain usable without scaling; a requested scaled yield explicitly
requires review. Search and category filters continue to work. Ranking
and filters distinguish confirmed, short and review-required quantities;
unknown prep times and ingredient costs sort last and are never guessed.

The read-only engine reuses normalized ingredient references, reusable
equivalences, compatible quantity conversions and physical package metadata.
A deterministic residual allocation prevents repeated/overlapping ingredients
from using the same quantity twice. It reserves ingredients for existing
cooking slots (including conservatively reserving ambiguous legacy or unknown
requirements), not dated plans for already-frozen portions. Every recommendation
is an additional cooking session, and no stock is consumed by viewing it.
Only known quantities can confirm availability; an estimated remainder may
require review. Expired stock and explicitly non-ingredient/ready-meal products
are excluded. An expired lot can imply a known fresh-food shortage; an
explicitly non-ingredient identity that is not covered by eligible stock is
review-required and cannot generate a shopping suggestion for that excluded
product. Eligible earliest expiry/opened contents are allocated first.
The existing placement model does not record an acquisition date for the
remaining batch, so it cannot reliably rank actual inventory age independently
of expiry; purchase history is not proof of which packages remain.

Availability ranking first places fully available recipes, then exact
shortages, then recipes requiring review. Within these buckets, the explainable
score is up to 100 points for the fraction of ingredients confirmed available,
plus 10 per ingredient allocated stock expiring in 0–3 days, 5 for 4–14 days
and 3 for opened quantities. Stable normalized names and IDs break ties.
Preparation time is read only from explicit saved recipe text metadata;
there is no persisted duration field. Cost is a proportional ingredient value
estimate from unique compatible products with known package sizes and saved
usual prices, never a forecast of the actual checkout total.

Users can open the original recipe, use the existing explicit cooking slot
selection, or confirm exact missing quantities in the shopping list. The
shopping preview accounts for already allocated cooking slots and compatible
pending manual physical shopping quantities. It reuses the established
physical-manual ID and authenticated v2 guarded shopping-only mutation,
recalculates the exact reviewed rows before submission, and never decreases
a pre-existing manual quantity or silently replaces a completed row.
Physical recipe shopping rows deliberately use the existing protected
`physical-manual:` contract: they cannot be checked off as ordinary manual
items; the purchase-review action requires a compatible pack and explicit
confirmation. Opening or cancelling that review makes no inventory write.
Incomplete or uncertain quantities are not automatically purchased. Changing
preview servings does not edit the recipe or store a new yield in the cooking
slot; actual cooking yield is confirmed through the existing cooking flow.

No new database schema or migration, external service, production-data change,
or deployment is required to validate this feature.
