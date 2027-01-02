# #398 — alphabetical display order

Name-based presentation lists use a base-sensitivity, natural numeric, locale-aware comparison (alphabetical), with stable IDs for ties. Never reorder stored records, matching inputs, or mutations. Placeholder and grouped structure stay intact; searching/filtering precedes presentation ordering.

Audited and updated:
- Pantry existing-product selector, receipt existing-product selector (including normalized imported invoices), shopping receipt/stock selectors, ingredient association (already locale-aware), pantry and cabinet item lists, product lookup before its result cap (exact matches remain first).
- Shopping pending/completed/dismissed groups, unplaced vs existing-stock choices.
- Offers product list, untracked price assignment, promotion product and category selectors, retailer filters and purchase selectors, manual usual-price retailer, flyer retailer.
- Budget product and recipe pickers; expense category editor; historical retailer filter; price analysis retailer filters.
- Recipe library and recipe category menus; cooking recipe picker; freezer location/category selectors and layout tile lists; default freezer inventory sort is name, alternative age/category options remain accessible.
- Kitchen walls and furniture lists and picker, grouped location options (existing wall grouping maintained), standalone location selectors; the room/cabinet names are the visible labels.

Intentional exceptions: purchase/history/date timelines and price changes, receipt/discount line order, ordered recipe ingredients and steps, meal plan days/slots, freezer compartment coordinates, kitchen drawing geometry, status and unit enums, color palette, shopping optimizer and recommendation rank, plan picker oldest-first recommendation, active promotion priority, OCR candidate order, and cloud/outbox/domain serialization. Do not alphabetize those by name. Existing exact-match priority and named recommendation ordering remain. Disabled placeholders remain first or in their prescribed group.
