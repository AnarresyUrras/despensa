-- UX-05B (#96): dedicated test project only. All fictional fixtures roll back.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  PERFORM set_config('kitchen96.hid', hid::text, true);
  PERFORM set_config('kitchen96.other_hid', other_hid::text, true);
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'Kitchen fictional fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (other_hid,'Kitchen foreign fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'cat:kitchen-fixture','cat','{"id":"cat:kitchen-fixture","name":"Fictional pantry"}'),
    (hid,'stock:kitchen-fixture','stock','{"id":"stock:kitchen-fixture","name":"Fictional rice","location":"Fictional pantry","closed":3,"opened":1,"unit":"Packungen"}'),
    (other_hid,'cat:foreign-fixture','cat','{"id":"cat:foreign-fixture","name":"Foreign pantry"}');
END;
$$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  hid uuid := current_setting('kitchen96.hid')::uuid;
  other_hid uuid := current_setting('kitchen96.other_hid')::uuid;
  lid text := 'kitchen-layout:household';
  original jsonb := '{"id":"kitchen-layout:household","walls":[{"id":"wall:a","name":"Wall A","width":10,"height":10,"furniture":[{"id":"item:a","name":"Cabinet A","type":"upper-cabinet","color":"#E3EDDF","x":0,"y":0,"width":4,"height":4,"locationId":"cat:kitchen-fixture"},{"id":"item:b","name":"Cabinet B","type":"lower-cabinet","color":"#E3EDDF","x":4,"y":0,"width":4,"height":4,"locationId":null}]}]}';
  updated jsonb;
  malformed jsonb;
  receipt jsonb;
  actual jsonb;
  before_items jsonb;
  after_items jsonb;
  op uuid := gen_random_uuid();
BEGIN
  IF current_user <> 'authenticated' OR auth.uid() IS NULL THEN RAISE EXCEPTION 'Unexpected test identity'; END IF;
  SELECT jsonb_agg(data ORDER BY id) INTO before_items FROM public.household_items WHERE household_id=hid AND kind <> 'kitchen_layout';
  receipt := public.save_kitchen_layout(hid,op,jsonb_build_object('expected',NULL,'next',original));
  IF receipt->'replayed' IS DISTINCT FROM 'false'::jsonb OR receipt->'records' IS DISTINCT FROM jsonb_build_array(jsonb_build_object('id',lid,'kind','kitchen_layout')) THEN RAISE EXCEPTION 'Invalid creation receipt'; END IF;
  receipt := public.save_kitchen_layout(hid,op,jsonb_build_object('expected',NULL,'next',original));
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Retry did not replay'; END IF;
  RAISE NOTICE 'PASS: creation and idempotent retry';
  updated := jsonb_set(original,'{walls,0,furniture,0,name}','"Renamed cabinet"');
  PERFORM public.save_kitchen_layout(hid,gen_random_uuid(),jsonb_build_object('expected',original,'next',updated));
  BEGIN
    PERFORM public.save_kitchen_layout(hid,gen_random_uuid(),jsonb_build_object('expected',original,'next',original));
    RAISE EXCEPTION 'Stale update accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id=lid;
  IF actual IS DISTINCT FROM updated THEN RAISE EXCEPTION 'Stale update changed layout'; END IF;
  RAISE NOTICE 'PASS: stale edit cannot overwrite a confirmed layout';
  malformed := jsonb_set(updated,'{walls,0,furniture,1,x}','3');
  BEGIN
    PERFORM public.save_kitchen_layout(hid,gen_random_uuid(),jsonb_build_object('expected',updated,'next',malformed));
    RAISE EXCEPTION 'Overlap accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  malformed := jsonb_set(updated,'{walls,0,furniture,0,width}','11');
  BEGIN
    PERFORM public.save_kitchen_layout(hid,gen_random_uuid(),jsonb_build_object('expected',updated,'next',malformed));
    RAISE EXCEPTION 'Out-of-bounds furniture accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  malformed := jsonb_set(updated,'{walls,0,furniture,0,locationId}','"cat:foreign-fixture"');
  BEGIN
    PERFORM public.save_kitchen_layout(hid,gen_random_uuid(),jsonb_build_object('expected',updated,'next',malformed));
    RAISE EXCEPTION 'Foreign mapping accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  RAISE NOTICE 'PASS: geometry and foreign mapping rejected';
  BEGIN
    PERFORM public.save_kitchen_layout(other_hid,gen_random_uuid(),jsonb_build_object('expected',NULL,'next',original));
    RAISE EXCEPTION 'Foreign household write accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.household_items SET data=original WHERE household_id=hid AND id=lid;
    RAISE EXCEPTION 'Direct overwrite accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM public.household_items WHERE household_id=hid AND id=lid;
    RAISE EXCEPTION 'Direct deletion accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=other_hid) THEN RAISE EXCEPTION 'Foreign household visible'; END IF;
  RAISE NOTICE 'PASS: authorization and direct-write guard';
  PERFORM public.save_kitchen_layout(hid,gen_random_uuid(),jsonb_build_object('expected',updated,'next',jsonb_build_object('id',lid,'walls','[]'::jsonb)));
  SELECT jsonb_agg(data ORDER BY id) INTO after_items FROM public.household_items WHERE household_id=hid AND kind <> 'kitchen_layout';
  IF before_items IS DISTINCT FROM after_items THEN RAISE EXCEPTION 'Kitchen edits changed inventory'; END IF;
  RAISE NOTICE 'PASS: removing all furniture preserves inventory and category records';

  -- A removed category must not prevent unrelated edits to an existing cabinet.
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'cat:kitchen-unused','cat','{"id":"cat:kitchen-unused","name":"Unused fictional pantry"}');
  actual := jsonb_build_object('id',lid,'walls','[]'::jsonb);
  updated := jsonb_set(original,'{walls,0,furniture,0,locationId}','"cat:kitchen-unused"');
  PERFORM public.save_kitchen_layout(hid,gen_random_uuid(),jsonb_build_object('expected',actual,'next',updated));
  DELETE FROM public.household_items WHERE household_id=hid AND id='cat:kitchen-unused' AND kind='cat';
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id='cat:kitchen-unused') THEN
    RAISE EXCEPTION 'Fixture category was not removed';
  END IF;
  actual := jsonb_set(updated,'{walls,0,furniture,0,name}','"Renamed stale mapping"');
  PERFORM public.save_kitchen_layout(hid,gen_random_uuid(),jsonb_build_object('expected',updated,'next',actual));
  malformed := jsonb_set(actual,'{walls,0,furniture,1,locationId}','"cat:kitchen-unused"');
  BEGIN
    PERFORM public.save_kitchen_layout(hid,gen_random_uuid(),jsonb_build_object('expected',actual,'next',malformed));
    RAISE EXCEPTION 'New stale association accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  updated := jsonb_set(actual,'{walls,0,furniture,0,locationId}','null');
  PERFORM public.save_kitchen_layout(hid,gen_random_uuid(),jsonb_build_object('expected',actual,'next',updated));
  SELECT data INTO STRICT actual FROM public.household_items WHERE household_id=hid AND id=lid;
  IF actual IS DISTINCT FROM updated THEN RAISE EXCEPTION 'Failed to clear stale association'; END IF;
  SELECT jsonb_agg(data ORDER BY id) INTO after_items FROM public.household_items WHERE household_id=hid AND kind <> 'kitchen_layout';
  IF before_items IS DISTINCT FROM after_items THEN RAISE EXCEPTION 'Stale association tests changed inventory'; END IF;
  RAISE NOTICE 'PASS: stale associations can be retained or cleared, never newly assigned';
END;
$$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: UX-05B kitchen layout integrity (fixtures rolled back)' AS result;
