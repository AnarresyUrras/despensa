# Privacy inbox arrival notice (implementation block of #320)

This source records the already tested privacy inbox arrival notification.
The recipient address, inbox ID and credentials are runtime secrets, never
repository configuration. The notice contains fixed text only: no sender,
subject, message body, attachment or personal data from the original mail.
The function verifies the raw-body Svix signature before sending anything,
matches the configured inbox and inbound unread inbox event, and limits
sending by four-hour UTC event-time buckets with Resend idempotency.

Required deployment secret names:
- `PRIVACY_INBOX_ID`
- `PRIVACY_INBOX_WEBHOOK_SECRET`
- `PRIVACY_INBOX_SEND_API_KEY` (dedicated sending-only key for the domain)
- `PRIVACY_INBOX_NOTICE_TO` (private fixed recipient, outside the sending domain)

Only the `inbox.email.received` event is used. The existing external webhook
authenticates with Svix, not a Supabase user JWT. Do not disable JWT validation
for any other function. No database/API service key or mailbox-read key is
required. Do not add a grocery `email.received` webhook to this endpoint.
No log or error body should disclose event data or credentials.

The source is byte-identical to the verified notice deployment:
- `index.ts`: SHA-256 `0321735ef3ecdd7dd7bd5945dacc2b8ef3152de1269c7c5933bd869e2147d8d5`
- `worker.mjs`: SHA-256 `3ecbc57b170f623556f18fde0b09bb174cb24070de01857a6fc3f4220a69b274`

The operational notice was independently confirmed by the owner on
31 December 2026 after a test email. The accompanying tests use fictional
data only and never send email. No production settings, keys, DNS or function
redeployment are required for this source-only PR. Any future redeployment
requires separate authorization and verification of the deployed version
and exact settings; do not copy credentials into test code or logs.
This does not finalize or publish the legal/privacy notice or complete #320.
