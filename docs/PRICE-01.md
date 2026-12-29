# Recorded product price history (#282)

The V2 catalog presents a collapsed historical price disclosure for each product.
It combines confirmed, non-void purchase lines and independently recorded catalog
observations. Viewing these sections does not create purchases or change the
catalog, inventory, budgets, or any database row. The original manual price
history/deletion control still manages only manual price observations.

Purchase observations require a reconciled EUR purchase header and positive,
known package quantities, using the stable product ID and the metadata captured
on the purchase line. Rates are computed per kilogram, litre or piece; the
selected unit is separate from other units. The purchase's line amount is net of
line discounts, but unallocated header coupons affect only the recorded expense,
not individual product prices. Duplicate receipt and manual-observation IDs do
not increase observation counts. Expired, future, malformed, incompatible or
unknown observations do not create a price estimate; historic records in a
selected period are shown as such, never as verified active offers. Neither a
manually observed price nor a paid price of unknown promotion status is assumed
regular.

The Spending price-trend disclosure compares two adjacent, equal-length
windows (30/90/365 days) ending at the selected month's end, capped at today.
A comparable series requires regular paid observations in both windows for
the same product, retailer and unit. Average rates are quantity-weighted and the
percentage difference uses the preceding window as its nonzero baseline.
Coverage and counts identify sparse or uncomparable series; the comparison is
not general inflation or guaranteed future price. Price change ranking can show
increases or decreases and filter retailers.

Both disclosures fail closed when verified household purchase/void/catalog data
is unavailable. They use the confirmed household snapshot, never the projected
outbox state. No SQL or deployment configuration change is needed.

Unit and connected UI regression tests cover reconciliation, multi-pack rates,
different units, provenance, period selection and void filtering. The dedicated
V2 scenario registers real fictional household purchases, checks both screens,
voids a purchase without deleting its record, and checks that the price history
updates while the manual observation remains.
