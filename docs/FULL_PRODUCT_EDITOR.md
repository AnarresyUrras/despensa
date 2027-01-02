# Canonical product editing (#411)
The existing-stock form and product detail (inventory/kitchen) open the same full
product editor. Offers uses the same editor and retains its separate history
correction action. A direct edit from an existing-stock draft returns to the
same form on save/cancel; only its selected product's canonical metadata changes.

The editor covers name, EAN, category, use, package count kind, contents and
physical unit, default location, normal price/retailer, target price, average
piece weight, and prepared yield (when applicable). Product/stock IDs and paid
purchase/movement snapshots are not editable metadata. A unit/size/kind change
requires an exact current stock snapshot and explicit confirmation. No stock
count or measured open remainder is automatically converted; an incompatible
measured remainder produces an action to review the particular placement.
Historical purchase correction remains separate. EAN changes synchronize only
existing redundant barcode evidence on explicitly linked recipe ingredients,
under the same atomic household lock and with exact snapshots. Cart and purchase
lines are untouched. Names and barcodes cannot be changed into duplicates.

## Migration ordering
`20270313_catalog_full_product_editor.sql` patches two reviewed exact function
bodies, keeping ACL, owner, security mode and search path. It accepts #406 alone
(e0606ece3feba7ef83d363c69666b69de381b122d19f0f4f99a292460b6049d5)
or #406 plus #322 membership-session floor
(c42406526f5077ccb2c605ffea08c782d3220d39d5bee3369f213d9a06942600).
Output hashes are respectively
8663f3c7d2a5485ebcb522be4d96089ee1849cd8e765007d9f7d83e8ce889677 and
5153c3b55177a2159015f1e578ae89c0fd5eb7424b6f1dcdb4f449fa73eb9e94.
Before deploying #322 after #411, its catalog source preflight must accept the
exact former hash and require the exact latter hash after injecting the floor.
Never broaden the guard. Install only after backup, green authenticated V2
checks and explicit production approval.
