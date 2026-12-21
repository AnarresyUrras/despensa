-- Fictional fixtures only; all state changes roll back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  today date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  expired jsonb := jsonb_build_object('id','plan:'||(today-61),'date',(today-61)::text,
    'mealId','meal-fixture','portions',2,'done',true,'completion',jsonb_build_object('movementId','log-fixture'));
  boundary jsonb := expired||jsonb_build_object('id','plan:'||(today-60),'date',(today-60)::text);
  overdue jsonb := expired-'completion'||jsonb_build_object('id','plan:'||(today-62),'date',(today-62)::text,'done',false);
  request jsonb := jsonb_build_object('entries',jsonb_build_array(expired));
  receipt jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
          (peer_id,'authenticated','authenticated',peer_id||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'History fictional fixture',upper(substr(replace(hid::text,'-',''),1,10)),owner_id);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,owner_id,'owner'),(hid,peer_id,'member');
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,expired->>'id','plan',expired),(hid,boundary->>'id','plan',boundary),(hid,overdue->>'id','plan',overdue),
    (hid,'log-fixture','log','{"id":"log-fixture","ts":"2026-03-01T12:00:00Z","name":"Fixture","qty":2,"scope":"freezer","type":"out"}');
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.clear_normalized_meal_plan_history(hid,gen_random_uuid(),jsonb_build_object('entries',jsonb_build_array(boundary)));
    RAISE EXCEPTION '60-day boundary incorrectly removed';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.clear_normalized_meal_plan_history(hid,gen_random_uuid(),jsonb_build_object('entries',jsonb_build_array(overdue)));
    RAISE EXCEPTION 'An unfinished plan was accepted for cleanup';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  PERFORM public.clear_normalized_meal_plan_history(hid,gen_random_uuid(),
    jsonb_build_object('entries',jsonb_build_array(expired||'{"portions":3}')));
  IF NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=expired->>'id') THEN
    RAISE EXCEPTION 'A stale cleanup removed a changed plan';
  END IF;
  receipt := public.clear_normalized_meal_plan_history(hid,op,request);
  IF receipt->'records' IS DISTINCT FROM jsonb_build_array(jsonb_build_object('id',expired->>'id','kind','plan'))
    OR public.clear_normalized_meal_plan_history(hid,op,request) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Unexpected cleanup receipt or replay';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=expired->>'id')
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND id IN (boundary->>'id',overdue->>'id','log-fixture'))<>3 THEN
    RAISE EXCEPTION 'Cleanup did not refresh or touched retained history';
  END IF;
  RESET ROLE;
  RAISE NOTICE 'PASS: v2 completed plan history cleanup';
END;
$test$;
ROLLBACK;
