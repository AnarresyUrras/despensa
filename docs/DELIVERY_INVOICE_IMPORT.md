# Digital grocery delivery invoices (#333)

The first source adapter supports the digitally generated REWE Lieferservice
invoice table (`Bezeichnung / Menge / MwSt. / Einzelpreis / Summe Pos.`).
A separate PDF chooser in receipt capture reads embedded text with the local,
version-matched PDF.js worker, groups by document coordinates and validates
row arithmetic, the signed invoice total and the tender split. The importer
fails closed for missing pages/columns, unreadable/unsupported files, passwords,
unknown negative rows, unsupported payment splits and non-reconciling amounts.
There is no image OCR or upload fallback for PDFs. The original interface for
photo receipts is unchanged.

The reader handles repeated table headers and wrapped descriptions, measured
quantities and explicit single package measures; ambiguous package sizes need
review rather than guessed quantities. Deposit charges, returns and delivery
fees are fixed non-stock rows. Explicit header coupons are separate; an
item-specific discount requires review and allocation to the net product line
or invoice coupon. Bonus balance used to pay is tender, not a coupon or a price
reduction, and newly earned bonus is not a payment. The confirmed accounting
choice is to use the **gross invoice amount, after invoice adjustments**, in
Gastos and keep the Bonus/card split separately visible in the purchase history.
Product prices use only the reconciled net product line amounts.

The PDF reader returns a sanitized normalized review draft only. Neither PDF
bytes, file name, document identity, raw extracted text, contact/address data,
customer identifiers nor card/bank data are written to the draft/outbox or
stored in the household. The delivery invoice number is hashed with the active
household identity into a deterministic UUID (no raw number retained). The
existing account/household-scoped 24h IndexedDB draft stores the review and
edits, not the original file. The durable purchase operation and the server's
household lock share the stable identity, so reimport and transport retries
cannot duplicate purchases or stock. A different request on the same operation
is rejected. Voiding remains separate from deletion of original purchase history.

The existing stock model requires uniform package sizes for a product. When a
varying weighed package conflicts with an existing product's fixed package
metadata, the review must explicitly select an appropriate variant or record the
line as expense-only; never overwrite the existing product's size or invent a
weight. The existing safe exact/historical product suggestions remain in use.

The additive migration `20270216_delivery_invoice_purchase.sql` extends the
existing member-checked purchase transaction, signed non-stock line validation,
and preserved receipt snapshot. No new public tables, permissions, production
writes or new provider credentials. Older purchases and ordinary coupons retain
their previous shape; no migration of historical data is required. Install and
verify the migration before deploying a client that stores invoice metadata.
All tests and fixtures in the repository are synthetic. A user's sample invoice
was checked privately against the PDF.js reader, and was not committed.

The invoice review has the same guarded close action beside the heading and
at the end of the form; either exits without saving. Both stay disabled while
a submission or pending sync locks the review (#340).
