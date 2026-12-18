-- BUG-143 (08B): disposable Supabase test project only. This test assumes
-- 08A and 08B are installed and rolls back all fictional rows.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  op2 uuid := gen_random_uuid();
  linked_op uuid := gen_random_uuid();
  req jsonb := '{"shopping":{"id":"auto:s1","name":"Beans","qty":4,"unit":"Dosen","done":false,"stockId":"s1","automatic":true},
    "target":{"stockId":"s1","name":"Beans","locationId":"shelf","unit":"Dosen","packSize":400,"packUnit":"g","expiry":""},"packages":2}';
  req2 jsonb;
  linked_req jsonb;
  result_data jsonb;
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'Fictional linked purchase',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'shelf','cat','{"id":"shelf","name":"Cans shelf"}'),
    (hid,'s1','stock','{"id":"s1","name":"Beans","location":"Cans shelf","closed":1,"opened":0,"min":5,"unit":"Dosen","packSize":400,"packUnit":"g","expiry":""}'),
    (hid,'s2','stock','{"id":"s2","name":"Other beans","location":"Cans shelf","closed":0,"opened":0,"min":0,"unit":"Dosen","packSize":400,"packUnit":"g","expiry":""}'),
    (hid,'check:auto:s1','shopping','{"id":"check:auto:s1","checkedFor":"auto:s1","name":"Beans","qty":4,"unit":"Dosen","auto":true,"done":false,"decisionToken":"fixture-token"}');
  -- An automatic need must not be redirected to a different stock row.
  BEGIN
    PERFORM public.confirm_reviewed_shopping_purchase(hid,gen_random_uuid(),jsonb_set(req,'{target,stockId}','"s2"'));
    RAISE EXCEPTION 'Expected stock identity conflict';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  -- Dismissal is authoritative even when a client still has an old review.
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'dismiss:auto:s1','shopping',jsonb_build_object('id','dismiss:auto:s1','dismissalFor','auto:s1','name','Beans',
       'qty',1,'auto',true,'done',false,'dismissedUntil',extract(epoch FROM statement_timestamp())*1000+3600000));
  BEGIN
    PERFORM public.confirm_reviewed_shopping_purchase(hid,gen_random_uuid(),req);
    RAISE EXCEPTION 'Expected hidden requirement rejection';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  DELETE FROM public.household_items WHERE household_id=hid AND id='dismiss:auto:s1';

  result_data := public.confirm_reviewed_shopping_purchase(hid,op,req);
  IF result_data->'replayed' IS DISTINCT FROM 'false'::jsonb
    OR result_data->'remainingQuantity' IS DISTINCT FROM '2'::jsonb
    OR jsonb_array_length(result_data->'records')<>4
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='s1') IS DISTINCT FROM '3'::jsonb
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id IN ('auto:s1','check:auto:s1'))
    OR NOT EXISTS(SELECT 1 FROM public._shopping_requirements_for_checks(hid) WHERE requirement_id='auto:s1' AND quantity=2) THEN
    RAISE EXCEPTION 'Automatic partial purchase mismatch';
  END IF;
  IF (public.confirm_reviewed_shopping_purchase(hid,op,req)->'replayed') IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Replay failed';
  END IF;
  BEGIN
    PERFORM public.confirm_reviewed_shopping_purchase(hid,gen_random_uuid(),req);
    RAISE EXCEPTION 'Expected stale requirement rejection';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  req2 := jsonb_set(jsonb_set(req,'{shopping,qty}','2'),'{packages}','4');
  result_data := public.confirm_reviewed_shopping_purchase(hid,op2,req2);
  IF result_data->'remainingQuantity' IS DISTINCT FROM '0'::jsonb
    OR EXISTS(SELECT 1 FROM public._shopping_requirements_for_checks(hid) WHERE requirement_id='auto:s1')
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='s1') IS DISTINCT FROM '7'::jsonb THEN
    RAISE EXCEPTION 'Overpurchase did not credit actual count';
  END IF;

  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'restock:fixture','shopping','{"id":"restock:fixture","stockId":"s1","name":"Beans","qty":6,"unit":"Dosen","done":false}');
  linked_req := jsonb_set(req,'{shopping}','{"id":"restock:fixture","stockId":"s1","name":"Beans","qty":6,"unit":"Dosen","done":false}');
  result_data := public.confirm_reviewed_shopping_purchase(hid,linked_op,linked_req);
  IF result_data->'remainingQuantity' IS DISTINCT FROM '4'::jsonb
    OR (SELECT data->'qty' FROM public.household_items WHERE household_id=hid AND id='restock:fixture') IS DISTINCT FROM '4'::jsonb
    OR (SELECT data->>'unit' FROM public.household_items WHERE household_id=hid AND id='restock:fixture') IS DISTINCT FROM 'Dosen'
    OR (SELECT data->'closed' FROM public.household_items WHERE household_id=hid AND id='s1') IS DISTINCT FROM '9'::jsonb
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>3 THEN
    RAISE EXCEPTION 'Linked manual partial purchase mismatch';
  END IF;
END;
$$;
SELECT 'PASS: BUG-143 linked reviewed purchases (fixtures rolled back)' AS result;
ROLLBACK;
