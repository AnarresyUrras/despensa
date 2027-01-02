# #373 — Average item mass for recipe estimates

In **Offers → Edit**, the optional average weight per item is entered in grams.
Existing unpriced pantry products can be selected under **Product** and saved
without creating a price; the price is still needed for a complete recipe cost.
Clearing the field removes its effect. No default, heuristic or retailer data
may assign it automatically.

Example: 750 g onions at €1.79, an entered average of 100 g per onion and 1 onion
in a four-serving recipe yield 24 cents for this ingredient. This is a current
estimate, not the cash cost or a historical price. Rounding retains the existing
recipe calculator's per-line and per-serving cent rounding. Explicit piece
quantities and a blank ingredient unit can be converted to grams only for a
gram-based product with user-provided positive finite average grams. Fractional
counts are supported for estimates. No density or reverse conversion is applied.
A gram ingredient still uses its actual quantity.

The optional canonical product JSON field `averageItemGrams` is validated by
both normalized client decoders and the existing catalog RPC. An omitted field
is preserved when a complete expected snapshot matches; explicit null clears
the conversion. Using the established atomic RPC avoids an extra public API,
permissions, outbox route, table, or separate settings scope. It must not be added
to receipt-derived metadata, purchase snapshots, stock, shopping, or cooking
deductions. A stale client that cannot decode a newly written field must update
the application; the deployment must refresh the client before using the field.

The migration `20270311_catalog_average_item_weight.sql` patches only the two exact
reviewed retailer-enabled catalog function bodies and retains original owner,
ACL, configuration and security mode. It is additive, performs no data writes,
and supports #322's guarded body when #322 is installed before #373. If #373 is
installed first, the #322 migration `20270304_household_session_normalized_floor.sql`
must include the following additional **catalog-only** branch in its reviewed
hash allowlist:
```sql
     ELSIF encode(sha256(convert_to(before_source,'UTF8')),'hex') =
       '411f698b98ab24682b16336ab574f52e65078506cfc1631c62788826f0c0cc1a' THEN
       before_hash:='411f698b98ab24682b16336ab574f52e65078506cfc1631c62788826f0c0cc1a';
       after_hash:='04c9b33ec6ef0e85466c711933dcfa2ffd3174ef3c10afb4af9d2e9a1ecd8897';
```
Both exact migration orders must converge to the latter hash; no arbitrary body
or ACL drift is accepted. Do not edit the unrelated #322 guard or grant access.
Production activation requires separate approval and SQL verification.
