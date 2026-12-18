# Squiroo restock email (#162)

## Staging first

1. Use an isolated test project with PET-01 installed. Apply only
   `migrations/20261218_resend_restock.sql` once. Run
   `tests/pet_restock_email.sql` there and require its PASS result.
2. Verify squiroo.app in Resend. Create a sending-only key restricted to
   squiroo.app. Set RESEND_API_KEY and RESTOCK_PROVIDER=resend in Edge secrets.
   Set RESTOCK_WORKER_TOKEN to a fresh random 64-character lowercase hex
   value. Keep secrets out of client variables, commands, logs and screenshots.
   Deploy with `supabase functions deploy restock-email --no-verify-jwt`
   after verifying the linked project. The function authenticates its own token.
3. In Supabase Cron use an Edge Function request to restock-email with POST,
   JSON and x-restock-worker-token from Vault. Restrict access to Vault and
   HTTP job metadata. First invoke {"action":"health"} and require ready.
   Health checks configuration only. Seed exclusively synthetic products,
   one verified controlled inbox and a second opted-out household. Evaluate
   today's shortages. Invoke {"action":"dispatch"} once per digest until empty.
   Check one German message, both MIME parts, mobile layout, escaped names,
   quantities, Squiroo link and inbox arrival. Confirm no second message on
   replay. Restock above threshold, cross again and check a new reservation.
   Test disabled alerts. Stop if provider or inbox results disagree.

## Cron prerequisites

Before configuring scheduled dispatch, verify that the pg_cron,
pg_net and Vault extensions are available and installed.

If pg_net is missing, install it using the SQL statement
`CREATE EXTENSION IF NOT EXISTS pg_net;`.

Verify both the Cron execution status and the HTTP response.
A successful Cron execution alone does not confirm that the
Edge Function request succeeded.

## Ownership and rollout

After green CI, review and production approval, disable the Apps Script
trigger and wait for active executions to finish. Inspect this aggregate
before switching and after the first scheduled run.

```sql
select outcome, count(distinct reservation_id) as digests, max(reserved_at) as latest
from public.inventory_restock_email_deliveries
group by outcome;
```

Reconcile reserved and uncertain rows against the previous sender's records
privately. Keep unresolved reservations blocked. Never delete or reset them.
Apply the additive migration and repeat setup with separate production secrets.
Rotate the worker token so stale jobs cannot claim. Leave pet-consumption-daily
at 00:15 UTC. Schedule dispatch every minute after consumption (for example
30-59 0 * * * UTC for up to 30 digests). Size the window for expected volume.
Check HTTP status and response body separately from cron submission. Require
empty before the window ends or extend it after checking the backlog.
Verify consumption audit, eligible households, reservation counts, Resend
events including delivery or bounce, and absence of duplicate messages.
Record UTC time, revision, counts and outcome privately.

The existing unique episode/user reservation commits before sending. Its UUID
is the [Resend idempotency key](https://resend.com/docs/dashboard/emails/idempotency-keys).
Only the winning invocation retries the same bytes, at most three attempts
within seconds. Longer rate limits stop the run. A 502 requires review of
rejected or uncertain receipts. A 503 may leave a reserved row after a crash
or failed acknowledgement. Reconcile manually even after the 24-hour provider
window. Never automatically replay these rows. Accepted records the provider
ID only. Verify delivery separately in Resend.

## Rollback

Pause dispatch and wait for outstanding HTTP calls. Reconcile as above.
Keep the schema and all deduplication rows. Switch RESTOCK_PROVIDER to relay,
restore RESTOCK_APP_URL, rotate the token in Edge and Apps Script and check
health. Restore only the original Apps Script trigger per README. Verify its
next execution, then revoke the unused sending key.
