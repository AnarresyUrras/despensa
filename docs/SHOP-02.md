# SHOP-02: next shop and budget forecast

The shopping list and Spending expose the same advisory basket estimate.
It uses only the active household's confirmed V2 snapshot and confirmed
price, promotion and expense-void sidecars. Pending operations are not
booked as expenses or used to claim a confirmed list. Checked and completed
items are omitted. The existing optimizer refuses overlapping requirements
and incompatible units; quantities are rounded to whole packages.
The default compares at most two retailers, excluding travel cost; the
user can inspect and select one-store or multi-store alternatives.
Expired, inactive and future promotions cannot be used. Valid current
promotions take priority over historical prices for the same product,
retailer and package size. Other historical observations are dated and
limited to 30 days; prices and availability are estimates, not guaranteed.

The forecast only subtracts classified food from the configured current
month's confirmed food ledger. Missing food prices, unknown categories,
unallocated coupons and unreconciled confirmed expenses prevent a definite
balance. Non-food prices can be excluded without assuming those products
are food. There is no write, new recommendation, purchase or inventory
mutation; existing saved optimizer recommendations continue to use their
original supported observation contract. No database migration is needed
beyond the two prior stacked issues (#281 and #283).

Unit and rendered tests cover missing/stale prices, rounding, prior checked
items, overlapping needs, coupon/unknown classifications, household scope,
negative remaining budget and navigation. The authenticated V2 browser test
covers the actual retail and promotion RPCs, budget read, checked item,
both views and unchanged inventory/expenses.
