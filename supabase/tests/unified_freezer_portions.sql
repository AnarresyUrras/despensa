-- Isolated PostgreSQL regression with fictional stock; all rows roll back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  add_op uuid := gen_random_uuid();
  take_op uuid := gen_random_uuid();
  meal jsonb := '{"id":"fixture-soup","name":"Fixture soup","date":"2026-01-08","portions":4,"small":2,"location":"Large freezer","box":"freezer-box:a","ingredients":[{"name":"Fixture rice","qty":1}],"photoPath":"fixture.jpg"}';
  layout_a jsonb := '{"id":"freezer-layout:a","name":"Large freezer","levels":1,"rows":1,"columns":1,"preferred":false,"compartments":[{"id":"freezer-box:a","name":"Box 1","level":0,"row":0,"column":0}]}';
  layout_b jsonb := '{"id":"freezer-layout:b","name":"Small freezer","levels":1,"rows":1,"columns":1,"preferred":true,"compartments":[{"id":"freezer-box:b","name":"Box 1","level":0,"row":0,"column":0}]}';
  req jsonb := '{"id":"fixture-soup","total":3,"source":{"location":"Large freezer","box":"freezer-box:a"},"destination":{"location":"Old freezer name","box":"freezer-box:b"},"expectedLocations":[{"location":"Large freezer","box":"freezer-box:a","medium":2,"small":2}]}';
  another jsonb;
  actual jsonb;
  receipt jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
          (peer_id,'authenticated','authenticated',peer_id||'@example.invalid'),
          (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Freezer fiction',upper(substr(replace(hid::text,'-',''),1,10)),owner_id),
          (other_hid,'Neighbor freezer fiction',upper(substr(replace(other_hid::text,'-',''),1,10)),outsider_id);
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES(hid,owner_id,'owner'),(hid,peer_id,'member'),(other_hid,outsider_id,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (other_hid,'freezer-layout:foreign','freezer_layout','{"id":"freezer-layout:foreign","name":"Outside","levels":1,"rows":1,"columns":1,"compartments":[{"id":"freezer-box:foreign","name":"Box 1","level":0,"row":0,"column":0}]}');
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.transfer_normalized_freezer_portions(hid,op,req);
    RAISE EXCEPTION 'V1 call succeeded';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  RESET ROLE;

  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'freezer-layout:a','freezer_layout',layout_a),(hid,'freezer-layout:b','freezer_layout',layout_b),
    (hid,'fixture-soup','meal',meal);
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.transfer_normalized_freezer_portions(hid,op,req);
    RAISE EXCEPTION 'Nonmember call succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  BEGIN
    PERFORM public.transfer_normalized_freezer_portions(hid,op,jsonb_set(req,'{destination,box}','"freezer-box:foreign"'));
    RAISE EXCEPTION 'Foreign compartment accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.transfer_normalized_freezer_portions(hid,op,req||'{"total":5}'::jsonb);
    RAISE EXCEPTION 'Excess transfer accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  receipt := public.transfer_normalized_freezer_portions(hid,op,req);
  IF receipt->'records' IS DISTINCT FROM '[{"id":"fixture-soup","kind":"meal"}]'::jsonb
    OR public.transfer_normalized_freezer_portions(hid,op,req) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Unexpected receipt or replay';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='fixture-soup';
  IF actual-'portionLocations' IS DISTINCT FROM meal OR actual->'portionLocations' IS DISTINCT FROM
    '[{"location":"Large freezer","box":"freezer-box:a","medium":0,"small":1},{"location":"Small freezer","box":"freezer-box:b","medium":2,"small":1}]'::jsonb THEN
    RAISE EXCEPTION 'Transfer lost portions, recipes, or canonical location';
  END IF;
  BEGIN
    PERFORM public.transfer_normalized_freezer_portions(hid,gen_random_uuid(),req);
    RAISE EXCEPTION 'An out-of-date transfer was accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  another := req||jsonb_build_object('total',1,'expectedLocations',actual->'portionLocations');
  PERFORM public.transfer_normalized_freezer_portions(hid,gen_random_uuid(),another);
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id='fixture-soup';
  IF actual IS DISTINCT FROM meal||'{"location":"Small freezer","box":"freezer-box:b"}'::jsonb THEN
    RAISE EXCEPTION 'Whole-source move did not collapse to a single allocation';
  END IF;

  PERFORM public.adjust_normalized_freezer_portion(hid,add_op,'{"mealId":"fixture-soup","size":"any","delta":1}');
  PERFORM public.adjust_normalized_freezer_portion(hid,take_op,'{"mealId":"fixture-soup","size":"any","delta":-1}');
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id='fixture-soup') IS DISTINCT FROM actual THEN
    RAISE EXCEPTION 'Generic add/take did not preserve total or metadata';
  END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>2
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='log' AND data->>'note' LIKE '%Größe%')
    OR EXISTS(SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=hid)
    OR has_function_privilege('anon','public.transfer_normalized_freezer_portions(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected movements, transaction marker or grants';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: unified v2 freezer portions and transfers' AS result;
