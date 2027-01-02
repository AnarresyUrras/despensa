-- Only disposable synthetic fixtures; never run on production.
-- Test exact shared operator query, no API grant, no storage metadata writes,
-- no files or Auth credentials. Production wrapper is a read-only transaction.
\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
  IF EXISTS(SELECT 1 FROM auth.users) OR EXISTS(SELECT 1 FROM public.households)
    OR EXISTS(SELECT 1 FROM storage.objects) THEN
    RAISE EXCEPTION 'Closure fixture requires an empty disposable database';
  END IF;
END;
$guard$;
SELECT gen_random_uuid() AS a, gen_random_uuid() AS b,
       gen_random_uuid() AS c, gen_random_uuid() AS d,
       gen_random_uuid() AS anon_actor, gen_random_uuid() AS unknown_actor,
       gen_random_uuid() AS shared_home, gen_random_uuid() AS sole_home,
       gen_random_uuid() AS inconsistent_home, gen_random_uuid() AS peer_home,
       gen_random_uuid() AS unrelated_home \gset
INSERT INTO auth.users(id,aud,role,email,is_anonymous)
VALUES (:'a','authenticated','authenticated','fixture-a-'||:'a'||'@example.invalid',false),
  (:'b','authenticated','authenticated','fixture-b-'||:'b'||'@example.invalid',false),
  (:'c','authenticated','authenticated','fixture-c-'||:'c'||'@example.invalid',false),
  (:'d','authenticated','authenticated','fixture-d-'||:'d'||'@example.invalid',false),
  (:'anon_actor','authenticated','authenticated',NULL,true);
INSERT INTO public.households(id,name,created_by) VALUES
  (:'shared_home','synthetic shared',:'a'),
  (:'sole_home','synthetic sole',:'a'),
  (:'inconsistent_home','synthetic inconsistent',:'a'),
  (:'peer_home','synthetic peer',:'b'),
  (:'unrelated_home','synthetic unrelated',:'c');
INSERT INTO public.household_members(household_id,user_id,role) VALUES
  (:'shared_home',:'a','owner'),(:'shared_home',:'b','member'),
  (:'sole_home',:'a','owner'),
  -- FK owner a is missing; b appears as the owner. Deleting a would cascade
  -- the household despite the missing membership. Never silently omit it.
  (:'inconsistent_home',:'b','owner'),
  (:'peer_home',:'b','owner'),(:'peer_home',:'a','member'),
  (:'unrelated_home',:'c','owner');
INSERT INTO auth.sessions(id,user_id,created_at) VALUES (gen_random_uuid(),:'a',now()),
  (gen_random_uuid(),:'b',now());
\ir ../operations/account_closure_preflight_query.sql
EXECUTE account_closure_preflight(:'a'::uuid) \gset
SELECT (:'closure_preflight_report'::jsonb->>'status'='review_required'
  AND :'closure_preflight_report'::jsonb->'closureAuthorized'='false'::jsonb
  AND :'closure_preflight_report'::jsonb->'counts' = jsonb_build_object(
    'relatedHouseholds',4,'membershipRows',3,'sharedFkOwnedHouseholds',2,
    'fkOwnedHouseholdsWithoutOtherMembers',1,'inconsistentOwnerHouseholds',1,
    'authSessionRows',1,'ownedStorageMetadataRows',0,'storageOwnershipDisagreements',0)
  AND :'closure_preflight_report'::jsonb->'requiredReview' ?& ARRAY[
    'transfer_shared_ownership','explicit_sole_household_decision',
    'resolve_ownership_inconsistency','account_for_all_memberships',
    'revoke_sessions_and_verify_cutoff','separate_verified_confirmation']
  AND position(:'a' IN :'closure_preflight_report')=0
  AND position(:'b' IN :'closure_preflight_report')=0
  AND position(:'unrelated_home' IN :'closure_preflight_report')=0
  AND position('synthetic' IN :'closure_preflight_report')=0) AS owner_ok \gset
\if :owner_ok
\else
  DO $$ BEGIN RAISE EXCEPTION 'Owner, missing owner membership, shared/sole, privacy or session counts incorrect'; END $$;
\endif
EXECUTE account_closure_preflight(:'d'::uuid) \gset
SELECT (:'closure_preflight_report'::jsonb->'closureAuthorized'='false'::jsonb
  AND :'closure_preflight_report'::jsonb->>'status'='review_required'
  AND :'closure_preflight_report'::jsonb->'counts' = jsonb_build_object(
    'relatedHouseholds',0,'membershipRows',0,'sharedFkOwnedHouseholds',0,
    'fkOwnedHouseholdsWithoutOtherMembers',0,'inconsistentOwnerHouseholds',0,
    'authSessionRows',0,'ownedStorageMetadataRows',0,'storageOwnershipDisagreements',0)) AS empty_ok \gset
\if :empty_ok
\else
  DO $$ BEGIN RAISE EXCEPTION 'Zero counts must not authorize closure'; END $$;
\endif
EXECUTE account_closure_preflight(:'unknown_actor'::uuid) \gset
SELECT (:'closure_preflight_report'::jsonb->>'status'='verified_account_unavailable'
  AND :'closure_preflight_report'::jsonb->'counts'='null'::jsonb
  AND :'closure_preflight_report'::jsonb->'closureAuthorized'='false'::jsonb) AS unknown_ok \gset
\if :unknown_ok
\else
  DO $$ BEGIN RAISE EXCEPTION 'Unknown identity must not produce counts or authorize closure'; END $$;
\endif
EXECUTE account_closure_preflight(:'anon_actor'::uuid) \gset
SELECT (:'closure_preflight_report'::jsonb->>'status'='verified_account_unavailable'
  AND :'closure_preflight_report'::jsonb->'counts'='null'::jsonb
  AND :'closure_preflight_report'::jsonb->'closureAuthorized'='false'::jsonb) AS anon_ok \gset
\if :anon_ok
\else
  DO $$ BEGIN RAISE EXCEPTION 'Anonymous identity must not produce counts or authorize closure'; END $$;
\endif
DEALLOCATE account_closure_preflight;
ROLLBACK;
SELECT 'PASS: operator closure preflight ownership, memberships, privacy and fail-closed account scope';
