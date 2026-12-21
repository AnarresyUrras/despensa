-- Run in an isolated database, after both v2 layout migrations. All fixtures roll back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  stranger_id uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  operation_id uuid := gen_random_uuid();
  kitchen_id constant text := 'kitchen-layout:household';
  pantry_id constant text := 'loc-10000000-0000-4000-8000-000000000001';
  freezer_location_id constant text := 'loc-10000000-0000-4000-8000-000000000002';
  first_freezer jsonb := '{"id":"freezer-layout:a","name":"Fixture first freezer","levels":1,"rows":1,"columns":1,"preferred":true,"initialFreezing":true,"compartments":[{"id":"freezer-box:a","name":"Box 1","level":0,"row":0,"column":0}]}';
  second_freezer jsonb := '{"id":"freezer-layout:b","name":"Fixture second freezer","levels":1,"rows":1,"columns":2,"preferred":true,"initialFreezing":true,"compartments":[{"id":"freezer-box:b","name":"Box 1","level":0,"row":0,"column":0}]}';
  fixture_meal jsonb := '{"id":"fixture-meal","name":"Fixture soup","date":"2026-01-08","portions":4,"small":0,"location":"Fixture first freezer","box":"freezer-box:a","ingredients":[]}';
  loose_meal jsonb := '{"id":"fixture-loose","name":"Fixture loose soup","date":"2026-01-08","portions":2,"small":0,"location":"Fixture first freezer","box":"","ingredients":[]}';
  kitchen jsonb := '{"id":"kitchen-layout:household","walls":[{"id":"wall-1","name":"Fixture wall","width":6,"height":3,"furniture":[{"id":"furniture-1","name":"Fixture cupboard","type":"upper-cabinet","color":"#595959","locationId":"loc-10000000-0000-4000-8000-000000000001","x":0,"y":0,"width":2,"height":2}]}]}';
  add_second jsonb;
  actual jsonb;
  receipt jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
          (peer_id,'authenticated','authenticated',peer_id||'@example.invalid'),
          (stranger_id,'authenticated','authenticated',stranger_id||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Layout fiction',upper(substr(replace(hid::text,'-',''),1,10)),owner_id);
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES(hid,owner_id,'owner'),(hid,peer_id,'member');
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'freezer-layout:a','freezer_layout',first_freezer),
    (hid,pantry_id,'location',jsonb_build_object('id',pantry_id,'type','custom','customName','Fixture pantry')),
    (hid,freezer_location_id,'location',jsonb_build_object('id',freezer_location_id,'type','custom','customName','Gefrierschrank')),
    (hid,'fixture-meal','meal',fixture_meal),(hid,'fixture-loose','meal',loose_meal);
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  add_second := jsonb_build_object('id','freezer-layout:b','expectedLayouts',jsonb_build_array(first_freezer),'next',second_freezer);

  PERFORM set_config('request.jwt.claim.sub',stranger_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.mutate_normalized_freezer_layout(hid,gen_random_uuid(),add_second);
    RAISE EXCEPTION 'A nonmember could change the freezer plan';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.save_normalized_kitchen_layout(hid,gen_random_uuid(),jsonb_build_object('expected',NULL,'next',kitchen));
    RAISE EXCEPTION 'A nonmember could change the kitchen plan';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  receipt := public.mutate_normalized_freezer_layout(hid,operation_id,add_second);
  IF jsonb_array_length(receipt->'records')<>2 OR
    public.mutate_normalized_freezer_layout(hid,operation_id,add_second) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Unexpected freezer receipt or replay';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  SELECT jsonb_agg(data ORDER BY id DESC) INTO actual FROM public.household_items WHERE household_id=hid AND kind='freezer_layout';
  IF actual IS DISTINCT FROM jsonb_build_array(second_freezer,first_freezer||'{"preferred":false,"initialFreezing":false}') THEN
    RAISE EXCEPTION 'New freezer geometry or atomic preferences were not saved: %',actual;
  END IF;
  BEGIN
    PERFORM public.mutate_normalized_freezer_layout(hid,gen_random_uuid(),add_second);
    RAISE EXCEPTION 'Stale freezer snapshot accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.mutate_normalized_freezer_layout(hid,gen_random_uuid(),
      jsonb_build_object('id','freezer-layout:a','expectedLayouts',actual,'next',(actual->1)||'{"compartments":[]}'));
    RAISE EXCEPTION 'Occupied compartment removed';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.mutate_normalized_freezer_layout(hid,gen_random_uuid(),
      jsonb_build_object('id','freezer-layout:a','expectedLayouts',actual,'next',(actual->1)||'{"name":"Renamed occupied"}'));
    RAISE EXCEPTION 'Freezer with name-only portions renamed';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  receipt := public.mutate_normalized_freezer_layout(hid,gen_random_uuid(),
    jsonb_build_object('id','freezer-layout:b','expectedLayouts',actual,'next',NULL));
  IF receipt->'deleted' IS DISTINCT FROM 'true'::jsonb OR
     EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND id='freezer-layout:b') OR
     (SELECT data FROM public.household_items WHERE household_id=hid AND id='fixture-meal') IS DISTINCT FROM fixture_meal THEN
    RAISE EXCEPTION 'Freezer deletion did not preserve its other inventory';
  END IF;

  BEGIN
    PERFORM public.save_normalized_kitchen_layout(hid,gen_random_uuid(),jsonb_build_object('expected',NULL,
      'next',jsonb_set(kitchen,'{walls,0,furniture,0,locationId}',to_jsonb(freezer_location_id))));
    RAISE EXCEPTION 'Reserved freezer location assigned as pantry furniture';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  receipt := public.save_normalized_kitchen_layout(hid,gen_random_uuid(),jsonb_build_object('expected',NULL,'next',kitchen));
  IF receipt->'records' IS DISTINCT FROM '[{"id":"kitchen-layout:household","kind":"kitchen_layout"}]'::jsonb THEN
    RAISE EXCEPTION 'Unexpected kitchen receipt';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=kitchen_id) IS DISTINCT FROM kitchen THEN
    RAISE EXCEPTION 'The other household member cannot read the saved kitchen';
  END IF;
  BEGIN
    PERFORM public.save_normalized_kitchen_layout(hid,gen_random_uuid(),jsonb_build_object('expected',NULL,'next',kitchen));
    RAISE EXCEPTION 'Stale kitchen snapshot accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  RESET ROLE;
  RAISE NOTICE 'PASS: v2 freezer and kitchen layout mutations';
END;
$test$;
ROLLBACK;
