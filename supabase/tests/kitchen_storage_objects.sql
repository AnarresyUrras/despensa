-- Only disposable synthetic fixtures; roll everything back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  hid uuid;
  location_op uuid := gen_random_uuid();
  loc text;
  op uuid := gen_random_uuid();
  layout jsonb := '{"id":"kitchen-layout:household","walls":[{"id":"wall:a","name":"Fixture wall","width":12,"height":10,"furniture":[{"id":"item:a","type":"fruit-bowl","name":"Fixture bowl","color":"#F0E3DB","x":0,"y":0,"width":3,"height":2,"locationId":null},{"id":"item:b","type":"storage-object","name":"Fixture basket","color":"#DCEBDD","x":3,"y":0,"width":3,"height":2,"locationId":null}]}]}';
  request jsonb; receipt jsonb; actual jsonb; invalid_layout jsonb;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) THEN RAISE EXCEPTION 'Use empty isolated test database'; END IF;
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
          (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  hid:=public.create_normalized_household('Fictional storage objects');
  receipt:=public.manage_normalized_pantry_location(hid,location_op,'{"mode":"create","name":"Fixture bowl"}');
  loc := receipt->>'locationId';
  IF loc IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.household_items WHERE household_id=hid AND id=loc AND kind='location'
  ) THEN RAISE EXCEPTION 'Pantry location creation not confirmed'; END IF;
  layout := jsonb_set(layout,'{walls,0,furniture,0,locationId}',to_jsonb(loc));
  request := jsonb_build_object('expected',NULL,'next',layout);
  receipt := public.save_normalized_kitchen_layout(hid,op,request);
  IF public.save_normalized_kitchen_layout(hid,op,request) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Unexpected replay';
  END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND kind='kitchen_layout';
  IF actual IS DISTINCT FROM layout THEN RAISE EXCEPTION 'Object layout changed'; END IF;
  invalid_layout := jsonb_set(layout,'{walls,0,furniture,1,locationId}','"unknown-location"');
  BEGIN
    PERFORM public.save_normalized_kitchen_layout(hid,gen_random_uuid(),jsonb_build_object('expected',layout,'next',invalid_layout));
    RAISE EXCEPTION 'Unknown location accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  invalid_layout := jsonb_set(layout,'{walls,0,furniture,1,x}','1');
  BEGIN
    PERFORM public.save_normalized_kitchen_layout(hid,gen_random_uuid(),jsonb_build_object('expected',layout,'next',invalid_layout));
    RAISE EXCEPTION 'Overlap accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  invalid_layout := jsonb_set(layout,'{walls,0,furniture,1,type}','"arbitrary-type"');
  BEGIN
    PERFORM public.save_normalized_kitchen_layout(hid,gen_random_uuid(),jsonb_build_object('expected',layout,'next',invalid_layout));
    RAISE EXCEPTION 'Arbitrary type accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM public.save_normalized_kitchen_layout(hid,gen_random_uuid(),jsonb_build_object('expected',layout,'next',jsonb_set(layout,'{walls,0,furniture}','[]')));
  IF NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=loc AND kind='location') THEN
    RAISE EXCEPTION 'Removing object removed location';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  BEGIN
    PERFORM public.save_normalized_kitchen_layout(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Outsider changed layout';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  IF has_function_privilege('anon','public.save_normalized_kitchen_layout(uuid,uuid,jsonb)','EXECUTE') OR
    NOT has_function_privilege('authenticated','public.save_normalized_kitchen_layout(uuid,uuid,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'Incorrect RPC ACL'; END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: kitchen storage objects, replay, geometry and location safety';
