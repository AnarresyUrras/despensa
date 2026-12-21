# Squiroo Auth email (#163)

This issue changes Supabase Auth mail, not the inventory notification worker
in [EMAIL-01](EMAIL-01.md). The source of truth for the desired production
configuration and the three HTML bodies is [auth-email/config.json](auth-email/config.json).
This file contains no credentials and **does not apply settings automatically**.

## Staging first

Use the isolated test Supabase project and a test frontend configured for that
project. Do not use any existing household account or production data.

1. In Resend, confirm `squiroo.app` is verified (SPF/DKIM records accepted).
   Check domain tracking settings. Click and open tracking must be disabled
   before Auth delivery; these settings are domain-wide, not key-specific.
   If a change would affect the inventory sender, obtain approval first.
2. Create a new sending-only API key restricted to `squiroo.app` specifically
   for the test Auth project. Do not reuse the restock key. Enter the key
   directly into the Supabase SMTP password field. No key in source,
   environment files, chat, shell history, screenshots, or test evidence.
3. In the **test project** open Authentication > SMTP Settings, enable
   custom SMTP and use the following values:
   - Sender email: `noreply@squiroo.app`
   - Sender name: `Squiroo`
   - Host: `smtp.resend.com`
   - Port: `465` (implicit TLS)
   - Username: `resend`
   - Password: dedicated Resend sending key
4. In Authentication > URL Configuration, use the test frontend's exact
   HTTPS URL as Site URL and allow only the exact test callback URLs;
   localhost is acceptable for local development on the test project only.
   Do not add a preview wildcard or localhost to the production allowlist.
5. In Authentication > Sign In / Providers > Email, keep email confirmation
   and secure email change enabled. Record the actual existing settings
   before editing. Do not switch off confirmation for testing.
6. In Authentication > Email Templates replace **Confirm signup**,
   **Reset password** and **Change email address** only with the corresponding
   subject and full HTML body from the manifest. The same email-change
   template is sent to each address; Supabase generates the separate link
   for each. Do not replace `{{ .ConfirmationURL }}` with a hardcoded link,
   a synthetic token, or a redirect constructed from untrusted input.
   The templates use the existing German default (not recipient-specific
   locale selection). No remote images, tracking pixels or scripts are needed.

## Redirect contract and verification

The existing browser client uses Supabase's normal email callback and
session detection. The application must not accept a user-supplied redirect
destination. Supabase supplies the Auth verification URL and uses the
configured Site URL if no explicit allowed redirect is sent. Production:
Site URL `https://www.squiroo.app`; exact root redirect
`https://www.squiroo.app/`. Check any other existing allowlisted URLs for
legitimate dependencies before removing them. Do not change production
settings as part of source validation.

Inspect actual links **privately** after delivery: the link should go to
the expected Auth verification host and redirect only to the approved
frontend, with no tracking-domain intermediate redirect. Never copy a
verification URL with a live token into an issue, log, screenshot, or fixture.
Check that the web app opens at the intended canonical origin without losing
the Auth callback. If mailbox security software prefetches single-use links,
record the failure and block rollout rather than weakening verification;
an explicit OTP or interstitial approach may be needed for those recipients.

## Application handling

The sign-in screen now has a password recovery request form. The app uses
Supabase's configured Site URL, validates the recovery callback through
the shared SDK, and displays a dedicated new-password form before loading
the household for that session. An expired or invalid callback does not
authorize a password update; the user can request a new email. A pending
recovery form is session-local: a full reload requires opening a new
recovery link if the consumed callback is no longer present.

Settings exposes an initially collapsed email change form for authenticated
users. The application requests the change through Supabase and never
claims that a pending change is complete. Supabase owns both verification
steps and the confirmed identity; inspect the actual email after both
confirmations. The new UI is translated in German, Spanish and English.

Signup, recovery and email changes deliberately omit a caller-supplied
redirect override. Production uses the exact Site URL above; test projects
must have their own correctly configured Site URL. No new database
migration or inventory data conversion is required.

## Controlled account validation

Use test-only mailboxes A and B that you control, with no household data.
Record only scenario ID, project environment, time (UTC), pass/fail, and
redacted error category. Do not capture credentials, addresses, tokens,
raw headers, links, message bodies, or inbox screenshots in the repository.

| Scenario | Expected result |
| --- | --- |
| Register A | One branded confirmation, sender matches; cannot sign in before confirmation; valid link confirms and login succeeds |
| Expired or reused signup link | Does not confirm another account or grant a new session |
| Reset A password | Generic request response; mail delivered; valid link enables choosing a new password; new credentials work, old credentials fail |
| Expired or reused recovery link | No new password update is authorized via the failed link; clear next step to request a new email |
| Change A to B | Two distinct confirmation mails; first confirmation alone does not change account email; second completes change; B signs in, A does not |
| Expired or reused change link | No additional account email change; fresh request requires expected confirmations |
| Mobile / accessibility | 320px and 375px widths: no clipped content, readable text, action link at least 44px tall, good contrast; check light/dark mail client if available |
| Delivery | Resend records delivery, controlled inbox receives each message, sender and domain authentication correct; provider acceptance alone is not delivery |
| Existing flows | Existing login, session refresh, logout, household membership and data isolation still work |
| Rate limited | Requests do not bypass Auth rate limits or expose account existence; no uncontrolled automatic retry |

For expiry use an isolated test project with a temporarily reduced
supported email OTP expiration (restore it afterward). Alternatively wait
for the configured expiration. For reused links open the original email
again in a separate clean browser profile, not a copied callback URL
that includes a live session. Inspect the actual account state in the
test project after each successful/failed operation.

## Limits and shared budget

Resend API keys separate credential access, not quotas. Check actual
account plan, usage, daily and monthly remaining allocation, and provider
rate limits before test and rollout. The advertised free transactional
plan is 100 emails/day and 3,000/month at review time; verify it in the
dashboard. Secure email change normally consumes two messages. Reserve
capacity for restock digests, test sends and potential retries. Auth's
built-in provider is heavily limited; custom SMTP enabled through the
dashboard defaults to 30 messages/hour (check the actual configuration).
Choose a conservative explicit Auth limit according to expected traffic,
shared budget and normal signup activity; do not increase it automatically
or disable per-address cooldowns. An hourly limit alone cannot guarantee
the daily/monthly budget. Monitor quota exhaustion, bounce and rate limits.

## Production rollout and rollback

After full staging acceptance, green PR-head CI and separate release approval:

1. Privately record previous SMTP enablement, server/port, sender, rate
   limits, email provider settings, exact Site URL and allowlist, and the
   three old subjects/bodies. Retain the previous credential securely
   in an approved password vault if applicable (do not expect a masked
   dashboard value to be retrievable). Ensure there is a feasible rollback
   before proceeding.
2. Create a separate production Auth key and apply the reviewed SMTP and
   template configuration to production; confirm the canonical production
   URL and both email security settings. Check the first controlled sends
   and application flows after the coordinated frontend release. Do not
   edit any inventory notification credentials, job or household data.
3. Pause rollout if delivery, confirmation, callback, user identity or
   household continuity fails. Restore the prior SMTP enablement,
   credentials, settings, templates, redirects and rate limits exactly
   using the private snapshot. Check a controlled login/confirmation
   and the existing restock sender. Revoke the new Auth key only after
   rollback and successful verification.

Rotate Auth keys independently: create a new domain-scoped sending key,
set the SMTP password directly in the correct project, test delivery,
then revoke the old Auth key. Keep inventory keys untouched. Never
publish either value.

## Validation status

Source regression tests exercise the local template and redirect contract
using fictional data. They are not tests of the live management settings,
actual token validity, sender authentication or inbox delivery. Record
actual prerequisite checks and staging/production outcomes in the issue
before final acceptance; leave unverified criteria pending.

## References

- [Supabase custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
- [Supabase email templates](https://supabase.com/docs/guides/auth/auth-email-templates)
- [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)
- [Supabase rate limits](https://supabase.com/docs/guides/auth/rate-limits)
- [Resend SMTP](https://resend.com/features/smtp-service)
- [Resend domain tracking](https://resend.com/blog/introducing-custom-tracking-domain)
- [Resend pricing](https://resend.com/pricing)
