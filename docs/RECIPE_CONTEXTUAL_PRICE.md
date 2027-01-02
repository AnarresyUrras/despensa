# #380 — Complete missing recipe price evidence inline

Recipe details → calculate price per serving now offers a targeted editor on
an explicitly associated household product. An onion by item count (including
a blank unit, as accepted by the existing average-weight calculation) linked
to a 750 g package can be resolved by entering real average grams per onion.
A 100 g average and €1.79 usual package price give 24 cents for one onion,
or €0.06 per serving for a four-serving recipe. No weight is pre-filled or
inferred. The estimate updates only after the confirmed catalog snapshot.

An explicitly measured ingredient can fill missing compatible package
contents and a manual usual price with optional supermarket in the same
editor. Only compatible concrete units are offered, and the actual content
must be supplied. A known conflicting unit, unknown ingredient quantity,
unlinked ingredient or unsupported measure (e.g. tablespoons) does not
invent a conversion: the existing ingredient editor/association remains
available. Existing usual prices are not overwritten merely to record weight.

The shared ContextualProductPriceEditor holds the exact observed canonical
product and price sidecar, sends only fields edited, and retains existing
category, barcode, storage location, stock unit, target price, retailer,
observations and all historical purchases. Its save callback uses the existing
catalog RPC and package correction stock-snapshot validation, including
explicit confirmation if current placements are affected. No new endpoint,
schema, stock row, cart, cooking, recipe assignment or purchase change is
introduced. Stale product/offer snapshots are rejected without overwriting.

The same editor can be consumed by stock/product detail with
`fields={{pack:false,weight:true,price:true}}` and the existing confirmed
catalog action; it does not navigate away or change the global editing state.

## Explicit recipe pack and clove quantities

Recipe-only estimates also accept positive container counts with a single
unambiguous **per-container** mass or volume written in the ingredient name:
e.g. `2 Dosen geschälte Tomaten (je ca. 400 g)`, `2 latas (cada lata
400 g)`, `2 cans (400 g each)`, or `2 bottles (750 ml per bottle)`.
The example means 800 g, even if the linked catalog product is recorded as
500 g per pack. Price is prorated on compatible actual package/receipt
evidence; no catalog metadata, historical receipt, recipe, pantry or cart
quantity is changed. Approximate qualifiers stay visible on the estimate.

Only explicit terminal per-pack expressions are recognized, with matching
container nouns when supplied. Bare weights, ranges, conflicting additional
weights, missing amounts, unsupported measures or mass/volume mismatches
remain unresolved; **Correct quantity in recipe** opens the normal recipe
editor instead of silently assigning a new value. The conversion is not used
by inventory/cooking/shopping or historical freezer value estimates.

The existing optional user-entered average mass now also works for the
explicit count unit `Zehe/Zehen`, `clove/cloves` or `diente/dientes`.
For a garlic product with €1.19 per 200 g and a user-confirmed 7 g per
counted clove, two cloves cost about €0.08. The weight must describe one
counted clove, not a garlic bulb or package. If missing, the inline prompt
names that counted unit. Other units (bulbs, slices, spoons) are not treated
as cloves, and no default weight is inferred.

## #385 — Piece-based package costs

An expressly associated product with a known positive integer piece count
per package now supplies the count dimension for a numeric recipe
ingredient with an omitted unit or explicit generic piece/count aliases.
For example, 2 cinnamon sticks from a package of 4 costing €2.29 are
estimated at €1.15 for the recipe, or €0.12 per serving of 10.
The calculation prioritizes the existing effective usual price and may use
only compatible eligible paid history if no usual price exists. Missing
prices can be completed in the existing contextual editor. No average
weight is necessary, inferred or persisted. Containers, cloves, spoons,
mass and volume units are not generic pieces. The association and recipe,
pantry, purchases and historical values remain unchanged.
