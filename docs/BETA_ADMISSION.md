# Controlled beta admission (#323)

The proposed admission gate uses Supabase's Before User Created Auth Hook,
available on Free and Pro. It checks an exact normalized email against a
temporary administrator-managed admission list. It does not grant household
access. Existing login, password recovery, account email changes and sessions
do not depend on this list. Email confirmation and normal Auth rate limits
remain necessary. It is not a replacement for household permissions or
additional protections for a later open registration phase.

The migration installs a private schema, bounded-expiry email digests and
a security-invoker hook callable only by the Auth role (in addition to
trusted database administrators). No list entries or activation settings
are included. These digests are pseudonymous personal data, not anonymous;
limit access, keep only timely entries and remove them when no longer needed.
Do not log addresses or publish admission records. Admission does not use
user-editable metadata. Invitees sign up with their authorized email address;
no mail is sent by the hook itself.

## Isolated verification before enabling any project

The path-filtered Beta admission Auth check workflow runs a fresh local stack
with the hook configured, isolated from the existing V2 matrix. It uses
synthetic accounts and local mail capture only; it checks actual Auth
registration, confirmation requirement, existing login/recovery and cleanup.

1. Run the synthetic SQL regression (grants, RLS, invoker mode and pure hook decisions) and full authentic V2 test matrix with the
   hook **disabled**. Confirm that existing application behavior is unchanged.
   The migration role cannot impersonate the Auth service role in managed
   Supabase; the separate real Auth check below proves the hook is callable
   with its actual restricted privileges. Never add a role grant to permit
   a SQL test to impersonate that service.
2. On an independently verified disposable test stack, seed a fictional
   allowlisted email with a short expiry; use a different fictional email
   for a denied registration. Enable the Before User Created hook for that
   stack only, with URI `pg-functions://postgres/public/check_beta_admission`.
3. Exercise real signup through Auth: allowed address, unrelated address,
   expired/revoked address, anonymous/unsupported provider denial, login and
   recovery of an existing synthetic account. Confirm denied requests cannot
   create Auth users and an allowed user still needs email verification under
   the intended settings. Do not rely on a UI-only restriction.
4. Disable the hook in the test stack and clean up synthetic fixtures. Record
   the actual Auth results separately from direct SQL function tests.

Production activation is **not part of this migration**. Prepare an approved
beta roster, review current Auth configuration, verify real isolated results,
and obtain explicit approval before enabling the hook. Do not activate with
an empty list unintentionally, and do not send invitations or modify account
data without approval. Emergency rollback is to disable the hook through Auth
configuration, not delete accounts or alter application RLS.

References: [Before User Created Hook](https://supabase.com/docs/guides/auth/auth-hooks/before-user-created-hook),
[Auth Hooks and permissions](https://supabase.com/docs/guides/auth/auth-hooks),
[Auth configuration](https://supabase.com/docs/guides/auth/general-configuration).

See [BETA_PILOT.md](BETA_PILOT.md) for the proposed opt-in cohort, localized
getting-started guidance, feedback process and go/no-go checklist. That
preparation does not activate admission or authorize invitations.
