-- Disposable synthetic fixture; no persisted rows.
BEGIN;
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid();
  outsider_id uuid:=gen_random_uuid();
  hid uuid;
  op uuid:=gen_random_uuid();
  loc_a text:='loc-'||gen_random_uuid();
  loc_b text:='loc-'||gen_random_uuid();
  loc_c text:='loc-'||gen_random_uuid();
  loc_d text:='loc-'||gen_random_uuid();
  loc_e text:='loc-'||gen_random_uuid();
  manual_id text;
  replacement_id text;
  layout jsonb:='{"id":"kitchen-layout:household","walls":[{"id":"wall:a","name":"Fixture wall","width":24,"height":14,"furniture":[{"id":"a","name":"Bowl","type":"fruit-bowl","color":"#F1E9D7","x":0,"y":0,"width":3,"height":2,"locationId":null},{"id":"b","name":"Bowl","type":"storage-object","color":"#F1E9D7","x":3,"y":0,"width":3,"height":2,"locationId":null},{"id":"c","name":"Rice","type":"shelf","color":"#F1E9D7","x":6,"y":0,"width":3,"height":2,"locationId":null},{"id":"d","name":"Spice","type":"drawer","color":"#F1E9D7","x":9,"y":0,"width":3,"height":2,"locationId":null},{"id":"e","name":"Box","type":"storage-object","color":"#F1E9D7","x":12,"y":0,"width":3,"height":2,"locationId":null},{"id":"f","name":"Oven","type":"oven","color":"#F1E9D7","x":15,"y":0,"width":3,"height":2,"locationId":null},{"id":"g","name":"Existing","type":"shelf","color":"#F1E9D7","x":18,"y":0,"width":3,"height":2,"locationId":null}]}]}';
  actual jsonb; next_layout jsonb; request jsonb; receipt jsonb;
  candidates jsonb; stock_before jsonb;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) THEN RAISE EXCEPTION 'Use empty isolated test database'; END IF;
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
          (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  hid:=public.create_normalized_household('Fictional automatic storage locations');
  manual_id:=public.manage_normalized_pantry_location(hid,gen_random_uuid(),'{"mode":"create","name":"Fixture wall – Bowl"}')->>'locationId';
  replacement_id:=public.manage_normalized_pantry_location(hid,gen_random_uuid(),'{"mode":"create","name":"Fixture replacement"}')->>'locationId';
  layout:=jsonb_set(layout,'{walls,0,furniture,6,locationId}',to_jsonb(manual_id));
  candidates:=jsonb_build_array(
    jsonb_build_object('itemId','a','locationId',loc_a),
    jsonb_build_object('itemId','b','locationId',loc_b),
    jsonb_build_object('itemId','c','locationId',loc_c),
    jsonb_build_object('itemId','d','locationId',loc_d),
    jsonb_build_object('itemId','e','locationId',loc_e));
  request:=jsonb_build_object('expected',NULL,'next',layout,'autoLocations',candidates);
  -- Deliberate overlap fails after preparing locations and rolls back all.
  BEGIN
    PERFORM public.save_normalized_kitchen_layout_with_locations(hid,gen_random_uuid(),request||jsonb_build_object(
      'next',jsonb_set(layout,'{walls,0,furniture,1,x}','1')));
    RAISE EXCEPTION 'Overlap accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=loc_a) THEN RAISE EXCEPTION 'Invalid geometry left a location'; END IF;
  BEGIN
    PERFORM public.save_normalized_kitchen_layout_with_locations(hid,gen_random_uuid(),request||jsonb_build_object('autoLocations',candidates-0));
    RAISE EXCEPTION 'Missing creation candidate accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.save_normalized_kitchen_layout_with_locations(hid,gen_random_uuid(),request||jsonb_build_object('autoLocations',
      candidates||jsonb_build_array(jsonb_build_object('itemId','f','locationId','loc-'||gen_random_uuid()))));
    RAISE EXCEPTION 'Nonstorage creation candidate accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  receipt:=public.save_normalized_kitchen_layout_with_locations(hid,op,request);
  BEGIN
    PERFORM public.save_normalized_kitchen_layout_with_locations(hid,op,request||jsonb_build_object('next',jsonb_set(layout,'{walls,0,name}','"Changed"')));
    RAISE EXCEPTION 'Reused operation ID accepted different request';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF jsonb_array_length(receipt->'createdLocations')<>5 OR jsonb_array_length(receipt->'records')<>6 OR
    public.save_normalized_kitchen_layout_with_locations(hid,op,request) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Bad creation/replay';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=loc_a AND data->>'customName'='Fixture wall – Bowl (2)')
    OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=loc_b AND data->>'customName'='Fixture wall – Bowl (3)') THEN
    RAISE EXCEPTION 'Duplicate names conflated';
  END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND kind='kitchen_layout';
  IF actual#>>'{walls,0,furniture,0,locationId}' IS DISTINCT FROM loc_a
    OR actual#>>'{walls,0,furniture,5,locationId}' IS NOT NULL OR actual#>>'{walls,0,furniture,6,locationId}' IS DISTINCT FROM manual_id THEN
    RAISE EXCEPTION 'Incorrect mappings';
  END IF;
  -- Renaming away and back still leaves operation evidence: never delete B.
  PERFORM public.rename_normalized_pantry_location(hid,gen_random_uuid(),jsonb_build_object(
    'locationId',loc_b,'expectedName','Fixture wall – Bowl (3)','name','Renamed storage'));
  PERFORM public.rename_normalized_pantry_location(hid,gen_random_uuid(),jsonb_build_object(
    'locationId',loc_b,'expectedName','Renamed storage','name','Fixture wall – Bowl (3)'));
  -- A real stock reference protects C.
  PERFORM public.create_normalized_manual_stock(hid,gen_random_uuid(),jsonb_build_object(
    'name','Fixture rice','ean','','locationId',loc_c,'freezerLayoutId',NULL,'freezerBoxId',NULL,
    'stockUnit','packages','packSize',400,'packUnit','g','closed',1,'opened',0,
    'openedRemaining',NULL,'remainingEstimated',false,'min',0,'expiry',''));
  SELECT jsonb_agg(data ORDER BY id) INTO stock_before FROM public.household_items WHERE household_id=hid AND kind='stock';
  -- D was once shared by a different object, then unlinked: preserve it.
  next_layout:=jsonb_set(actual,'{walls,0,furniture,6,locationId}',to_jsonb(loc_d));
  PERFORM public.save_normalized_kitchen_layout_with_locations(hid,gen_random_uuid(),
    jsonb_build_object('expected',actual,'next',next_layout,'autoLocations','[]'::jsonb));
  actual:=next_layout;
  next_layout:=jsonb_set(actual,'{walls,0,furniture,6,locationId}',to_jsonb(manual_id));
  PERFORM public.save_normalized_kitchen_layout_with_locations(hid,gen_random_uuid(),
    jsonb_build_object('expected',actual,'next',next_layout,'autoLocations','[]'::jsonb));
  actual:=next_layout;

  -- Replace A/B/C/D with the actual existing manual location, unlink E.
  next_layout:=actual;
  FOR i IN 0..3 LOOP
    next_layout:=jsonb_set(next_layout,ARRAY['walls','0','furniture',i::text,'locationId'],to_jsonb(replacement_id));
  END LOOP;
  next_layout:=jsonb_set(next_layout,'{walls,0,furniture,4,locationId}','null');
  request:=jsonb_build_object('expected',actual,'next',next_layout,'autoLocations','[]'::jsonb);
  op:=gen_random_uuid();
  receipt:=public.save_normalized_kitchen_layout_with_locations(hid,op,request);
  IF receipt->'deletedLocations' IS DISTINCT FROM jsonb_build_array(loc_a) OR
    public.save_normalized_kitchen_layout_with_locations(hid,op,request) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Unsafe cleanup or replay: %',receipt;
  END IF;
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=loc_a)
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND id IN (loc_b,loc_c,loc_d,loc_e,manual_id,replacement_id))<>6 THEN
    RAISE EXCEPTION 'Incorrect location cleanup';
  END IF;
  BEGIN
    PERFORM public.save_normalized_kitchen_layout_with_locations(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Stale snapshot accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  receipt:=public.save_normalized_kitchen_layout_with_locations(hid,gen_random_uuid(),
    jsonb_build_object('expected',next_layout,'next',next_layout,'autoLocations','[]'::jsonb));
  IF receipt->'createdLocations'<>'[]'::jsonb THEN RAISE EXCEPTION 'Existing unlinked object recreated'; END IF;
  IF (SELECT jsonb_agg(data ORDER BY id) FROM public.household_items WHERE household_id=hid AND kind='stock') IS DISTINCT FROM stock_before
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='purchase') THEN
    RAISE EXCEPTION 'Kitchen layout changed stock or expenses';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  BEGIN
    PERFORM public.save_normalized_kitchen_layout_with_locations(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Outsider changed layout';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  IF EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) role_name
    WHERE has_table_privilege(role_name,'public.inventory_operations','INSERT')
      OR has_table_privilege(role_name,'public.inventory_operations','UPDATE')
      OR has_table_privilege(role_name,'public.inventory_operations','DELETE')) THEN
    RAISE EXCEPTION 'Operation provenance is client-writable';
  END IF;
  IF has_function_privilege('anon','public.save_normalized_kitchen_layout_with_locations(uuid,uuid,jsonb)','EXECUTE') OR
    NOT has_function_privilege('authenticated','public.save_normalized_kitchen_layout_with_locations(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Incorrect RPC ACL';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: automatic kitchen locations, atomicity, uniqueness, cleanup, replay and authorization';
