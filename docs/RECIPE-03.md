# RECIPE-03: estimated cost per serving

Recipe cards/details, the current meal and dated meal plan show the
estimated food cost per serving. Detail and planned meals also show the
batch amount at the actual recipe yield or planned quantity. The estimate
uses the shared budget calculation with the latest compatible paid price
observations of the last 90 days, from the active household's confirmed
V2 data only. The shared price history validates EUR receipts, reconciliation,
unique identities, linked product and dates; explicit voids are excluded.
Pending operations, offers, invented conversions and unknown quantities
do not qualify as actual paid prices.

The estimate is shown only when every structured ingredient is priced
and the yield is valid. Missing links, quantities, units, stale prices,
or absent structured ingredients/servings explain why instead of showing
a partial per-serving total. A truly tiny nonzero estimate is displayed as
under one cent, not a free recipe. The price is a current estimate, not the
historical cost of a frozen batch or a booked expense. No write, migration,
or change to inventory or meal-planning semantics is needed.
