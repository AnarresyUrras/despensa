# In-app notification center (#73, NOTIFY-01)

Open it via **Overview → Notifications** or the secondary app navigation. It
derives reminders from the current resolved stock, freezer inventory, confirmed
consumption rules and the latest comparable recorded catalog price at each
retailer. No external monitoring or delivery is involved.

- The existing stock expiry field is labelled MHD (best-before). The reminder
  labels it accordingly and asks the user to check the package and observe
  any use-by date. A separate use-by date input does not yet exist in the
  normalized stock contract. The reminder renderer distinguishes an explicitly
  typed use-by date if such a source is introduced; it never infers safety.
- Expiry dates up to the configured interval, including past dates and today,
  require positive stock; invalid/unknown dates produce no fabricated reminder.
- Freezer review age is a configurable reminder (not an estimate of whether
  food is safe). Only stocked entries with valid dates are used.
- Low stock uses the existing per-placement minimum. A currently confirmed
  restock warning takes precedence over a duplicate low-stock warning.
- Known target-price matches use latest compatible observations per shop,
  adjustable recency, and comparable package quantities. They are explicitly
  historical prices, not an assertion of a live offer.

Personal preferences and read/snoozed/dismissed state apply to an account and
household only, stored in two additive RLS tables referencing exact
household membership. Demo settings stay local. Alert rows are never
persisted or shared, so the same inventory cause is deterministically deduplicated.
A snoozed reminder returns after 24 hours; changed cause evidence yields a
new reminder, while low-stock and restock states expire after seven days so
a repeating quantity cannot suppress new episodes indefinitely. The view
refreshes personal state every fifteen seconds and when focused; failed saves
are not displayed as confirmed. No new stock/purchase writes occur except the
existing explicit linked restock-to-shopping action.

No Web Push implementation or permission prompt is included; in-app reminders
do not need permission. Closed-app delivery and new delivery channels require
separate design/privacy review. Existing email settings remain independent and
unchanged. A user can configure in-app categories; there are no new email
or background side effects. Install the additive SQL migration before enabling
the center in production.
