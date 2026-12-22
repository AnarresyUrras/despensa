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

## Pantry locations (#208)

The manual stock selector derives its grouped display labels from the saved
kitchen layout: the current wall prefixes the furniture name (wall – furniture) to identify mapped locations, including
all references when multiple pieces of furniture share one location ID.
Unmapped locations and the existing freezer shortcut remain available.
No layout mapping is created or edited by the selector.

Renaming uses the stable location ID and the name observed when the form opened.
The v2 RPC updates only the location's custom display name. Its type, number,
product/category defaults, stock IDs, and kitchen furniture links do not change.
The v1 RPC atomically updates the location and its live stock/catalog label
references, including historical aliases. It rejects ambiguous names and names
that would adopt unresolved references. Historical movements are not rewritten.
The dedicated `Gefrierschrank` marker is reserved by the existing TK workflows;
it is not a user-editable pantry location. A v1 name must also survive the legacy
reader's alias normalization unchanged.

Both RPCs enforce membership, the active storage contract, the observed name,
duplicate-name validation, and an idempotent operation receipt. Generic v2
writes remain blocked. See the Supabase README for rollout and isolated tests.
