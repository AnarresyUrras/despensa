# Pantry stock relocation (#310)

Normalized V2 stock cards in inventory and the kitchen plan provide a Move
action. The destination uses saved kitchen wall groups and natural alphabetical
ordering. A mapped destination displays the exact wall-prefixed furniture or
object label from the plan, not the translated legacy storage name. Shared
locations list their mapped furniture labels once, retaining a single location
ID. Unmapped locations retain their existing name; the underlying location name
is still editable, but it does not rename the furniture. Moving the whole placement to an empty pantry location preserves its
stock ID. A partial move creates a second placement of the same product and
keeps the original metadata and restock threshold on the original placement;
the new placement starts with a zero threshold. Product identity, barcode,
default location, and completed purchase history are untouched.

Closed and opened package counts are selectable. Splitting a known pooled
opened remainder requires an explicitly entered moved quantity in its canonical
unit; neither side may exceed capacity. An unknown remainder stays unknown.
Moves into an existing placement merge only when expiry, notes and opened
measurement availability are compatible. Removing the source during a merge
is prohibited if it has a minimum threshold, a consumption rule or an active
shopping link; the user can choose another location instead. Moving the entire
stock into an empty location preserves the source identity and its linked
settings. Frozen compartments retain their separate existing action.

The additive migration introduces `move_normalized_pantry_stock`. It checks
authenticated membership and the V2 contract, serializes writes using the
household lock, verifies observed source and destination state, conserves stock
and returns the exact idempotent outbox receipt. An independent transfer
movement (type `move`) records the two locations without creating a purchase
or consumption event. No production data is changed by installing the SQL.

The isolated SQL fixture covers split, merge, whole move, stale source and
destination, idempotency, access control, and preserved product identity.
The V2 browser tests exercise inventory partial moves and opened-package
relocation from a selected kitchen cabinet on mobile and desktop, verifying
quantity, identity, and destination after reload. Unit and integration tests verify exact outbox receipts and
explicit split amounts, with no writes on cancellation.
