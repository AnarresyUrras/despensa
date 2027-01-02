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
