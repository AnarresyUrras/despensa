-- #321: private OPERATOR diagnostics only, no migration or API grant.
-- Do not run against production without the owner's approval for this exact
-- account, verified requester/scope, and a verified target database.
-- Never collect the output in public CI logs, Git, chat or ordinary email.
-- Use a direct privileged psql connection and -v verified_user_id=UUID.
\set ON_ERROR_STOP on
\if :{?verified_user_id}
\else
  DO $missing$ BEGIN RAISE EXCEPTION 'Missing verified_user_id; no data query executed'; END $missing$;
\endif
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '3s';
-- Fail rather than report falsely empty counts if an RLS policy filters them.
-- This setting does not grant bypass privileges.
SET LOCAL row_security = off;
-- Explicit benign syntax/type check before any access to the data.
SELECT (:'verified_user_id'::uuid <> '00000000-0000-0000-0000-000000000000'::uuid) AS nonzero_uuid \gset
\if :nonzero_uuid
  \ir account_closure_preflight_query.sql
  EXECUTE account_closure_preflight(:'verified_user_id'::uuid);
  DEALLOCATE account_closure_preflight;
\else
  DO $invalid$ BEGIN RAISE EXCEPTION 'Missing a nonzero verified account UUID; no data query executed'; END $invalid$;
\endif
COMMIT;
