import { createPrivacyInboxNotice } from './worker.mjs';

// Deploy only this function with --no-verify-jwt. The external Resend POST
// is authenticated by its raw-body Svix signature before any network action.
Deno.serve(createPrivacyInboxNotice({
  inboxId: Deno.env.get('PRIVACY_INBOX_ID'),
  secret: Deno.env.get('PRIVACY_INBOX_WEBHOOK_SECRET'),
  apiKey: Deno.env.get('PRIVACY_INBOX_SEND_API_KEY'),
  recipient: Deno.env.get('PRIVACY_INBOX_NOTICE_TO'),
}));
