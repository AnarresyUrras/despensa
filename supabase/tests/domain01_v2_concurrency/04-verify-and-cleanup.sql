-- DOMAIN-01 #70. DISPOSABLE TEST DATABASE ONLY. Never run on production.
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout='1200ms';
SET LOCAL statement_timeout='45s';
-- Select the fictional fixture member before switching to the authenticated API role.
SELECT set_config('request.jwt.claim.sub',m.user_id::text,true),
       set_config('request.jwt.claims',jsonb_build_object('sub',m.user_id,'role','authenticated','email','fictional-member@example.invalid')::text,true)
FROM public.household_members m JOIN public.households h ON h.id=m.household_id
WHERE h.id='90c01a70-4781-4d98-a535-814230067003' AND h.name='DOMAIN01 v2 concurrency fixture' AND m.role='member';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  hid constant uuid := '90c01a70-4781-4d98-a535-814230067003';
  receipt jsonb;
BEGIN
  IF current_user <> 'authenticated' OR auth.uid() IS NULL OR public.get_household_domain_state(hid)->'domainVersion' IS DISTINCT FROM '2'::jsonb THEN RAISE EXCEPTION 'Missing authenticated fixture session'; END IF;
  IF NOT pg_try_advisory_xact_lock(70002,1) OR NOT pg_try_advisory_xact_lock(70002,2) THEN RAISE EXCEPTION 'Wait for both sessions to finish'; END IF;
  BEGIN
    PERFORM public.apply_cooked_batch_operation(hid,'90c01a70-4781-4d98-a535-814230067021','{"domainVersion":2,"action":"consume","recipeId":"202","batchId":null,"size":"M","quantity":1}'::jsonb);
    RAISE EXCEPTION 'Consumption of reserved portion unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.apply_batch_plan_operation(hid,'90c01a70-4781-4d98-a535-814230067022','{"domainVersion":2,"action":"save","date":"2099-12-29","expected":null,"recipeId":"202","allocations":[{"batchId":"cooked-batch:legacy:202","medium":1,"small":0}]}'::jsonb);
    RAISE EXCEPTION 'Over-reservation unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.apply_stock_batch_operation(hid,'90c01a70-4781-4d98-a535-814230067023','{"domainVersion":2,"action":"consume","productId":"101","batchId":null,"quantity":1,"which":"closed"}'::jsonb);
    RAISE EXCEPTION 'Consumption of depleted stock unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  receipt := public.apply_cooked_batch_operation(hid,'90c01a70-4781-4d98-a535-814230067024','{"domainVersion":2,"action":"consume","recipeId":"202","batchId":null,"size":"S","quantity":1}'::jsonb);
  IF public.apply_cooked_batch_operation(hid,'90c01a70-4781-4d98-a535-814230067024','{"domainVersion":2,"action":"consume","recipeId":"202","batchId":null,"size":"S","quantity":1}'::jsonb) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN RAISE EXCEPTION 'Session B consumption replay differs'; END IF;
END;
$test$;
RESET ROLE;
DO $test$
DECLARE
  hid constant uuid := '90c01a70-4781-4d98-a535-814230067003';
  batch jsonb;
  stock jsonb;
  plan jsonb;
BEGIN
  SELECT i.data INTO STRICT batch FROM public.household_items i WHERE i.household_id=hid AND i.id='cooked-batch:legacy:202' AND i.kind='cooked_batch';
  SELECT i.data INTO STRICT stock FROM public.household_items i WHERE i.household_id=hid AND i.id='stock-batch:legacy:101' AND i.kind='stock_batch';
  SELECT i.data INTO STRICT plan FROM public.household_items i WHERE i.household_id=hid AND i.id='plan:2099-12-30' AND i.kind='plan';
  IF batch->'medium' IS DISTINCT FROM '1'::jsonb OR batch->'small' IS DISTINCT FROM '0'::jsonb
    OR stock->'closed' IS DISTINCT FROM '0'::jsonb OR stock->'opened' IS DISTINCT FROM '1'::jsonb
    OR plan->'allocations' IS DISTINCT FROM '[{"batchId":"cooked-batch:legacy:202","medium":1,"small":0}]'::jsonb
    OR plan->'done' IS DISTINCT FROM 'false'::jsonb
    OR EXISTS(SELECT 1 FROM public.household_items i WHERE i.household_id=hid AND i.id='plan:2099-12-29')
    OR (SELECT count(*) FROM public.inventory_operations o WHERE o.household_id=hid)<>4
    OR (SELECT count(*) FROM public.inventory_operations o WHERE o.household_id=hid AND o.result IS NOT NULL AND o.operation_id IN ('90c01a70-4781-4d98-a535-814230067011','90c01a70-4781-4d98-a535-814230067012','90c01a70-4781-4d98-a535-814230067013','90c01a70-4781-4d98-a535-814230067024'))<>4
    OR (SELECT count(*) FROM public.household_items i WHERE i.household_id=hid AND i.kind='log')<>3
    OR NOT EXISTS(SELECT 1 FROM public.household_items i WHERE i.household_id=hid AND i.id='202' AND i.kind='recipe' AND i.data->>'photoPath'='fictional/photo.png' AND i.data->>'pdfPath'='fictional/recipe.pdf') THEN
    RAISE EXCEPTION 'Final inventory, reservation, receipts, history or recipe mismatch';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.households WHERE id=hid AND name='DOMAIN01 v2 concurrency fixture') THEN RAISE EXCEPTION 'Fixture identity mismatch'; END IF;
END;
$test$;
SET CONSTRAINTS ALL IMMEDIATE;
DELETE FROM public.households WHERE id='90c01a70-4781-4d98-a535-814230067003' AND name='DOMAIN01 v2 concurrency fixture';
COMMIT;
SELECT 'PASS: v2 concurrent consumption and reservations verified; fictional fixture removed' AS result;
