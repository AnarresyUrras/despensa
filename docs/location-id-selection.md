# BUG-143: location selection boundary (07D)

The inventory, barcode, catalog and receipt review forms use location
objects with an ID as the option value and a label for display. The
legacy `data.categories` array is currently the source of those objects;
the normalized runtime contract already defines `data.locations`.
No product classification is implied by a legacy physical location.

- A new manual form or scan starts with the first available location if
  no selection exists. Opening the form or scanner captures that ID.
- A selected ID is retained when the display label or order changes.
  The legacy writer resolves the latest label at confirmation time.
- A removed, ambiguous or unknown location must be explicitly corrected;
  a stale nonempty ID must not redirect stock to an arbitrary location.
- Editing a stock record starts with its actual location, while editing
  a catalog product starts with its usual location. A barcode already
  present in inventory continues to replenish the existing stock row.
- Receipt review retains IDs in the draft and resolves labels only when
  creating the legacy purchase RPC payload. Expense-only lines do not
  require a stock location.
- Grouping resolves each legacy stock label to at most one location;
  stock with an unresolved or ambiguous label remains under Other.
  The kitchen layout and freezer layout visuals remain unchanged.

Version 1 still stores labels in `stock.location` and
`catalog.defaultLocation`. The bridge does not add normalized fields
to legacy persisted rows and does not change the existing database RPC
contract. A v1 client cannot make a server-side ID-based guarantee if a
label is concurrently renamed after the payload is prepared. The v2
writer must validate IDs authoritatively inside its transaction.
Existing orphaned stock labels or invalid catalog defaults require
selection of a valid location when editing. No data migration is
performed here. Default location and category inference in the
normalized purchase flow remain subsequent work.
