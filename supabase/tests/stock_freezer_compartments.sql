-- Disposable fictional fixture. Roll back all rows.
BEGIN;
DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_household uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  layout jsonb := '{"id":"freezer-layout:test-stock","name":"Fixture TK","levels":1,"rows":1,"columns":1,"compartments":[{"id":"freezer-box:test-stock","name":"Box 1","level":0,"row":0,"column":0}]}';
  stock jsonb := '{"id":"fixture-tk-stock","name":"Fictional beans","location":"Gefrierschrank","closed":1,"opened":0,"unit":"Packungen","packSize":700,"packUnit":"g","freezerBoxId":"freezer-box:test-stock"}';
  expected jsonb := '{"closed":1,"opened":0,"location":"Gefrierschrank","freezerBoxId":"freezer-box:test-stock"}';
  receipt jsonb;
  actual jsonb;
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'Stock map fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (other_household,'Other stock map fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES
    (hid,actor,'owner'),(other_household,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES (hid,layout->>'id','freezer_layout',layout);
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  IF has_function_privilege('anon','public.create_freezer_stock(uuid,uuid,jsonb)','EXECUTE') OR
     NOT has_function_privilege('authenticated','public.create_freezer_stock(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected freezer stock RPC privileges';
  END IF;

  BEGIN
    PERFORM public.create_freezer_stock(other_household,gen_random_uuid(),jsonb_build_object('stock',stock));
    RAISE EXCEPTION 'A box from another household was accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.household_items WHERE household_id=other_household AND kind='stock') THEN
    RAISE EXCEPTION 'Rejected write was not rolled back';
  END IF;

  receipt := public.create_freezer_stock(hid,op,jsonb_build_object('stock',stock));
  IF receipt->>'action' IS DISTINCT FROM 'create_stock' OR receipt->'replayed' IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'Wrong create receipt: %', receipt;
  END IF;
  IF NOT (receipt->'records' @> '[{"id":"cat:freezer-stock","kind":"cat"}]'::jsonb) OR
     NOT EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND id='cat:freezer-stock'
       AND kind='cat' AND data->>'name'='Gefrierschrank') THEN
    RAISE EXCEPTION 'Missing purchase-compatible freezer location';
  END IF;
  receipt := public.create_freezer_stock(hid,op,jsonb_build_object('stock',stock));
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Create was not replayed'; END IF;
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id=stock->>'id' AND kind='stock';
  IF actual IS DISTINCT FROM stock THEN RAISE EXCEPTION 'Stock placement or amount lost: %', actual; END IF;
  IF EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='meal') THEN
    RAISE EXCEPTION 'Frozen stock created meal portions';
  END IF;

  BEGIN
    DELETE FROM public.household_items WHERE household_id=hid AND id=layout->>'id';
    RAISE EXCEPTION 'Occupied freezer was deleted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;

  PERFORM public.edit_inventory_item(hid,gen_random_uuid(),jsonb_build_object(
    'kind','stock','id',stock->>'id','expected',expected,
    'changes','{"location":"Schrank 1","freezerBoxId":""}'::jsonb));
  SELECT data INTO actual FROM public.household_items WHERE household_id=hid AND id=stock->>'id';
  IF actual IS DISTINCT FROM stock || '{"location":"Schrank 1","freezerBoxId":""}'::jsonb THEN
    RAISE EXCEPTION 'Moving out of the freezer changed unrelated fields: %', actual;
  END IF;
  BEGIN
    PERFORM public.edit_inventory_item(hid,gen_random_uuid(),jsonb_build_object(
      'kind','stock','id',stock->>'id','expected',expected,
      'changes','{"location":"Gefrierschrank","freezerBoxId":"freezer-box:other"}'::jsonb));
    RAISE EXCEPTION 'Stale move was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  DELETE FROM public.household_items WHERE household_id=hid AND id=layout->>'id';
END
$test$;
ROLLBACK;
