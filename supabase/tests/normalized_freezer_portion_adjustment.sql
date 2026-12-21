-- Isolated PostgreSQL regression with fictional data, rolled back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  take_op uuid := gen_random_uuid();
  meal jsonb := '{"id":"fixture-meal","name":"Fixture stew","date":"2026-01-08","portions":4,"small":2,"location":"Large freezer","box":"freezer-box:a","ingredients":[{"name":"Fixture rice","qty":1}],"photoPath":"fixture.jpg","portionLocations":[{"location":"Large freezer","box":"freezer-box:a","medium":2,"small":1},{"location":"Small freezer","box":"freezer-box:b","medium":0,"small":1}]}';
  empty_meal jsonb := '{"id":"fixture-empty","name":"Fixture soup","date":"2026-01-08","portions":0,"small":0,"location":"Large freezer","box":"freezer-box:a","ingredients":[]}';
  req jsonb := '{"mealId":"fixture-meal","size":"M","delta":1}';
  receipt jsonb;
  actual jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
          (peer_id,'authenticated','authenticated',peer_id||'@example.invalid'),
          (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Freezer adjustment fiction',upper(substr(replace(hid::text,'-',''),1,10)),owner_id);
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES(hid,owner_id,'owner'),(hid,peer_id,'member');
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.adjust_normalized_freezer_portion(hid,op,req);
    RAISE EXCEPTION 'V1 call succeeded';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  RESET ROLE;

  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'freezer-layout:a','freezer_layout','{"id":"freezer-layout:a","name":"Large freezer","levels":1,"rows":1,"columns":1,"preferred":false,"compartments":[{"id":"freezer-box:a","name":"Box 1","level":0,"row":0,"column":0}]}'),
    (hid,'freezer-layout:b','freezer_layout','{"id":"freezer-layout:b","name":"Small freezer","levels":1,"rows":1,"columns":1,"preferred":true,"compartments":[{"id":"freezer-box:b","name":"Box 1","level":0,"row":0,"column":0}]}'),
    (hid,'fixture-meal','meal',meal),(hid,'fixture-empty','meal',empty_meal),
    (hid,'fixture-other','shopping','{"id":"fixture-other","name":"Fixture sugar","qty":1,"done":false}');
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.adjust_normalized_freezer_portion(hid,op,req);
    RAISE EXCEPTION 'Nonmember call succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  BEGIN
    PERFORM public.adjust_normalized_freezer_portion(hid,op,req||'{"delta":2}'::jsonb);
    RAISE EXCEPTION 'Unsupported delta succeeded';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.adjust_normalized_freezer_portion(hid,op,req||'{"mealId":"fixture-other"}'::jsonb);
    RAISE EXCEPTION 'A shopping item was treated as a meal';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  receipt := public.adjust_normalized_freezer_portion(hid,op,req);
  IF receipt->'records' IS DISTINCT FROM jsonb_build_array(
       jsonb_build_object('id','fixture-meal','kind','meal'),jsonb_build_object('id','op:'||op,'kind','log'))
    OR public.adjust_normalized_freezer_portion(hid,op,req) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Unexpected receipt or replay';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='fixture-meal';
  IF actual IS DISTINCT FROM jsonb_set(meal||'{"portions":5}'::jsonb,'{portionLocations,0,medium}','3') THEN
    RAISE EXCEPTION 'Addition affected an unrelated allocation or recipe field';
  END IF;
  PERFORM public.adjust_normalized_freezer_portion(hid,take_op,req||'{"size":"S","delta":-1}'::jsonb);
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='fixture-meal';
  IF actual IS DISTINCT FROM (meal-'portionLocations')||'{"portions":4,"small":1}'::jsonb
    OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='op:'||take_op
      AND data @> '{"scope":"freezer","location":"Small freezer","qty":1,"type":"out"}'::jsonb) THEN
    RAISE EXCEPTION 'Taking S did not use the preferred available compartment';
  END IF;
  PERFORM public.adjust_normalized_freezer_portion(hid,gen_random_uuid(),'{"mealId":"fixture-empty","size":"S","delta":1}');
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id='fixture-empty')
    IS DISTINCT FROM empty_meal||'{"portions":1,"small":1}'::jsonb THEN
    RAISE EXCEPTION 'Manual addition to an empty recipe lost its address';
  END IF;
  BEGIN
    PERFORM public.adjust_normalized_freezer_portion(hid,gen_random_uuid(),'{"mealId":"fixture-empty","size":"M","delta":-1}');
    RAISE EXCEPTION 'Unsupported size was taken';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  RESET ROLE;
  IF (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>3
    OR EXISTS(SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=hid)
    OR has_function_privilege('anon','public.adjust_normalized_freezer_portion(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected movements, transaction marker or grants';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: v2 freezer portion adjustment' AS result;
