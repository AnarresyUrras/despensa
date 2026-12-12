-- DOMAIN-01 #70. DISPOSABLE TEST DATABASE ONLY. Never run on production.
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout='1200ms';
SET LOCAL statement_timeout='15s';
-- Select the fictional fixture member before switching to the authenticated API role.
SELECT set_config('request.jwt.claim.sub',m.user_id::text,true),
       set_config('request.jwt.claims',jsonb_build_object('sub',m.user_id,'role','authenticated','email','fictional-member@example.invalid')::text,true)
FROM public.household_members m JOIN public.households h ON h.id=m.household_id
WHERE h.id='90c01a70-4781-4d98-a535-814230067003' AND h.name='DOMAIN01 v2 concurrency fixture' AND m.role='member';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  hid constant uuid := '90c01a70-4781-4d98-a535-814230067003';
BEGIN
  IF current_user <> 'authenticated' OR auth.uid() IS NULL OR public.get_household_domain_state(hid)->'domainVersion' IS DISTINCT FROM '2'::jsonb THEN RAISE EXCEPTION 'Missing authenticated fixture session'; END IF;
  IF pg_try_advisory_xact_lock(70002,1) THEN RAISE EXCEPTION 'Session A not ready; no concurrent test'; END IF;
  BEGIN
    PERFORM public.apply_cooked_batch_operation(hid,'90c01a70-4781-4d98-a535-814230067021','{"domainVersion":2,"action":"consume","recipeId":"202","batchId":null,"size":"M","quantity":1}'::jsonb);
    RAISE EXCEPTION 'Concurrent portion consumption unexpectedly succeeded';
  EXCEPTION WHEN lock_not_available THEN NULL; END;
  BEGIN
    PERFORM public.apply_batch_plan_operation(hid,'90c01a70-4781-4d98-a535-814230067022','{"domainVersion":2,"action":"save","date":"2099-12-29","expected":null,"recipeId":"202","allocations":[{"batchId":"cooked-batch:legacy:202","medium":1,"small":0}]}'::jsonb);
    RAISE EXCEPTION 'Concurrent reservation unexpectedly succeeded';
  EXCEPTION WHEN lock_not_available THEN NULL; END;
  BEGIN
    PERFORM public.apply_stock_batch_operation(hid,'90c01a70-4781-4d98-a535-814230067023','{"domainVersion":2,"action":"consume","productId":"101","batchId":null,"quantity":1,"which":"closed"}'::jsonb);
    RAISE EXCEPTION 'Concurrent stock consumption unexpectedly succeeded';
  EXCEPTION WHEN lock_not_available THEN NULL; END;
  IF pg_try_advisory_xact_lock(70002,1) THEN RAISE EXCEPTION 'Session A ended before assertions completed'; END IF;
  PERFORM pg_advisory_xact_lock(70002,2);
  PERFORM pg_sleep(2);
END;
$test$;
ROLLBACK;
SELECT 'PASS: session B rejected three concurrent conflicts' AS result;
