# Active promotions (#283)

V2 promotion records are separate from catalog observations, purchases and
inventory. A manually confirmed retailer, source, observation date, and
inclusive validity interval are required. No historical observation counts as
a current deal. The product-level price comparison is by compatible base unit.
The current view ranks confirmed shopping needs and stock thresholds first;
the target-price comparison always uses the current catalog target and known
pack quantity. Retailer/category filters and an archived/future view do not
alter the ledger or purchase-derived price history.

The existing in-app notification preference and maximum observation age apply.
Alerts are computed only for current, needed, comparable, target-reaching
promotions in a confirmed household scope; duplicate retailer/product alerts
select the best comparable unit price. They are advisory, not a live verification
of stock or availability in the store. Historical price observations remain
visible through the catalog timeline but cannot generate V2 offer notifications.

## Storage and checkout boundary

Install `20270212_active_promotions.sql` before deploying the feature. It adds
a household-scoped RLS table (authenticated member read only), revision-checked
save RPC and a guarded, durable-outbox shopping proposal RPC. Writes require
membership, active V2 contract and household lock; existing catalog/receipt
records are untouched. A proposal captures the selected whole-package count,
valid current promotion ID/revision, and writes a physical shopping quantity
plus advisory retailer note. The RPC rejects stale or expired promotions,
ambiguous identity, duplicates/derived requirements and unrelated households.
Replay is tied to the exact operation ID and payload. Nothing is purchased or
added to stock. Already listed needs remain unchanged. The ordinary shopping
review is still required to book a purchase; the note is the original suggested
retailer, not a guarantee of future price or retailer.

The frontend hides promotion data when its scope is unconfirmed or unavailable,
does not stage metadata changes offline, and refreshes after edits/focus.
On rollback leave the additive table intact (no rows need to be removed).
Validate SQL and authenticated real-V2 browser tests only in isolated disposable
environments, never against production.

## Verification

Rollback SQL regression `supabase/tests/active_promotions.sql` covers dates,
source, peer and outsider access, stale revisions, retries, low-stock overlap,
exact generated shopping row and no expense or stock writes. The authentic V2
browser suite covers mobile, manual registration, archived/current separation,
household scope, duplicate rejection and notifications. Unit/component tests
verify ranking, thresholds, unknown stock, incomparable units, notification
deduplication and localized actions.
