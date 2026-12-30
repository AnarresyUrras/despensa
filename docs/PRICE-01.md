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

## Tracked references (#311)

The tracked products list (including its dashboard count) excludes products
without a positive manual or compatible confirmed paid price. This does not
remove the product from pantry or other inventory views. The Product form can
assign a manual reference directly to an existing, unpriced product; its
stable ID and existing stock are retained.

A confirmed purchase immediately contributes its actual paid total, number
of packages, package size and calculated price per kg/litre/piece. The latest
paid observation and the historical retailer comparison use those details.
Voiding a purchase removes its reference from confirmed price history; no
duplicate manual price observation is written. Explicit usual and target
prices retain priority. When compatible explicitly regular purchases exist,
their quantity-weighted price can provide a labelled, estimated usual price.
Unknown promotion status does not establish a usual price. Missing values are
displayed as a dash; V2 manual target input is optional and a missing target
does not generate a 20% discount target. A manually recorded quote for a
receipt-only reference first requires a user-entered usual price because the
existing sidecar requires a positive usual price. Manual deletion continues
to operate on manual observations only.

The historical comparison is not the active promotions list. A historical
price is only rated favorably against a known compatible reference or an
explicit target. No SQL, historical backfill or production configuration
change is needed.
