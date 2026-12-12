-- DOMAIN-01 #70. DISPOSABLE TEST DATABASE ONLY. Never run on production.
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout='1200ms';
SET LOCAL statement_timeout='45s';
-- Select the fictional fixture member before switching to the authenticated API role.
SELECT set_config('request.jwt.claim.sub',m.user_id::text,true),
       set_config('request.jwt.claims',jsonb_build_object('sub',m.user_id,'role','authenticated','email','fictional-owner@example.invalid')::text,true)
FROM public.household_members m JOIN public.households h ON h.id=m.household_id
WHERE h.id='90c01a70-4781-4d98-a535-814230067003' AND h.name='DOMAIN01 v2 concurrency fixture' AND m.role='owner';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  hid constant uuid := '90c01a70-4781-4d98-a535-814230067003';
  receipt jsonb;
  deadline timestamptz;
BEGIN
  IF current_user <> 'authenticated' OR auth.uid() IS NULL OR public.get_household_domain_state(hid)->'domainVersion' IS DISTINCT FROM '2'::jsonb THEN RAISE EXCEPTION 'Missing authenticated fixture session'; END IF;
  PERFORM public.apply_batch_plan_operation(hid,'90c01a70-4781-4d98-a535-814230067011','{"domainVersion":2,"action":"save","date":"2099-12-30","expected":null,"recipeId":"202","allocations":[{"batchId":"cooked-batch:legacy:202","medium":1,"small":0}]}'::jsonb);
  receipt := public.apply_cooked_batch_operation(hid,'90c01a70-4781-4d98-a535-814230067012','{"domainVersion":2,"action":"consume","recipeId":"202","batchId":null,"size":"M","quantity":1}'::jsonb);
  IF public.apply_cooked_batch_operation(hid,'90c01a70-4781-4d98-a535-814230067012','{"domainVersion":2,"action":"consume","recipeId":"202","batchId":null,"size":"M","quantity":1}'::jsonb) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN RAISE EXCEPTION 'Session A consumption replay differs'; END IF;
  PERFORM public.apply_stock_batch_operation(hid,'90c01a70-4781-4d98-a535-814230067013','{"domainVersion":2,"action":"consume","productId":"101","batchId":null,"quantity":3,"which":"closed"}'::jsonb);
  -- The advisory lock signals readiness; the real conflicts must come from the RPC row locks.
  PERFORM pg_advisory_xact_lock(70002,1);
  deadline := clock_timestamp()+interval '30 seconds';
  LOOP
    IF NOT pg_try_advisory_lock(70002,2) THEN EXIT; END IF;
    PERFORM pg_advisory_unlock(70002,2);
    IF clock_timestamp()>deadline THEN RAISE EXCEPTION 'Session B did not finish in time; A rolls back'; END IF;
    PERFORM pg_sleep(0.1);
  END LOOP;
END;
$test$;
COMMIT;
SELECT 'PASS: session A committed reservation and consumption' AS result;
