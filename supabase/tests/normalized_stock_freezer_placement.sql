-- Disposable DB only: no persistent rows. Requires one fictional Auth user.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $setup$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_household uuid := gen_random_uuid();
  loc text := 'loc-'||gen_random_uuid();
  another text := 'loc-'||gen_random_uuid();
  product text := 'product-'||gen_random_uuid();
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by)
  SELECT id,'Fictional freezer placement',upper(substr(replace(id::text,'-',''),1,10)),actor
  FROM unnest(ARRAY[hid,other_household]) AS x(id);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'freezer-layout:a','freezer_layout','{"id":"freezer-layout:a","name":"Fixture TK","levels":1,"rows":1,"columns":2,"compartments":[{"id":"freezer-box:a","name":"Box A","level":0,"row":0,"column":0},{"id":"freezer-box:b","name":"Box B","level":0,"row":0,"column":1}]}'),
    (other_household,'freezer-layout:other','freezer_layout','{"id":"freezer-layout:other","name":"Other TK","levels":1,"rows":1,"columns":1,"compartments":[{"id":"freezer-box:other","name":"Box Z","level":0,"row":0,"column":0}]}'),
    (hid,'soup','meal','{"id":"soup","name":"Fixture soup","date":"2026-01-01","portions":20,"small":0,"location":"Fixture TK","box":"freezer-box:a","ingredients":[]}');
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,loc,'location',jsonb_build_object('id',loc,'type','custom','customName','Vorrat')),
    (hid,another,'location',jsonb_build_object('id',another,'type','custom','customName','Other cabinet')),
    (hid,product,'product',jsonb_build_object('id',product,'name','Fixture peas','ean','','categoryId',NULL,
      'defaultLocationId',loc,'stockUnit','bags','packSize',400,'packUnit','g')),
    (hid,'pantry-peas','stock',jsonb_build_object('id','pantry-peas','productId',product,'locationId',loc,
      'closed',3,'opened',1,'openedRemaining',120,'min',1,'notes','Keep frozen')),
    (hid,'another-peas','stock',jsonb_build_object('id','another-peas','productId',product,'locationId',another,
      'closed',2,'opened',0,'openedRemaining',NULL,'min',0));
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  UPDATE public.household_storage_contracts SET writes_paused=true WHERE household_id=hid;
  PERFORM set_config('stock_tk.hid',hid::text,true);
  PERFORM set_config('stock_tk.other',other_household::text,true);
  PERFORM set_config('stock_tk.loc',loc,true);
  PERFORM set_config('stock_tk.another',another,true);
  PERFORM set_config('stock_tk.prod',product,true);
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  IF has_function_privilege('anon','public.move_normalized_stock_to_freezer(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected anonymous freezer placement privileges';
  END IF;
END;
$setup$;

SET LOCAL ROLE authenticated;
DO $paused$
BEGIN
  PERFORM public.move_normalized_stock_to_freezer(current_setting('stock_tk.hid')::uuid,gen_random_uuid(),'{}');
  RAISE EXCEPTION 'Paused household accepted movement';
EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL;
END;
$paused$;
RESET ROLE;
UPDATE public.household_storage_contracts SET writes_paused=false
  WHERE household_id=current_setting('stock_tk.hid')::uuid;

SET LOCAL ROLE authenticated;
DO $test$
DECLARE
  hid uuid := current_setting('stock_tk.hid')::uuid;
  other_household uuid := current_setting('stock_tk.other')::uuid;
  loc text := current_setting('stock_tk.loc');
  another text := current_setting('stock_tk.another');
  product text := current_setting('stock_tk.prod');
  first_op uuid := gen_random_uuid();
  move_op uuid := gen_random_uuid();
  req jsonb := jsonb_build_object('stockId','pantry-peas','freezerLayoutId','freezer-layout:a',
    'freezerBoxId','freezer-box:a','expectedLocationId',loc,'expectedFreezerBoxId',NULL);
  receipt jsonb;
  moved jsonb;
  original jsonb;
  soup jsonb;
  freezer_location_id text;
BEGIN
  SELECT data INTO STRICT original FROM public.household_items WHERE household_id=hid AND id='pantry-peas';
  SELECT data INTO STRICT soup FROM public.household_items WHERE household_id=hid AND id='soup';
  BEGIN
    PERFORM public.move_normalized_stock_to_freezer(other_household,gen_random_uuid(),req);
    RAISE EXCEPTION 'Other household accepted request';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.move_normalized_stock_to_freezer(hid,first_op,req||'{"freezerLayoutId":"freezer-layout:other","freezerBoxId":"freezer-box:other"}');
    RAISE EXCEPTION 'Other household box was selected';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  receipt := public.move_normalized_stock_to_freezer(hid,first_op,req);
  freezer_location_id := receipt->>'locationId';
  SELECT data INTO STRICT moved FROM public.household_items WHERE household_id=hid AND id='pantry-peas';
  IF receipt->>'freezerBoxId' IS DISTINCT FROM 'freezer-box:a'
    OR moved IS DISTINCT FROM original||jsonb_build_object('locationId',freezer_location_id,'freezerBoxId','freezer-box:a')
    OR (SELECT data->>'customName' FROM public.household_items WHERE household_id=hid AND id=freezer_location_id)
      IS DISTINCT FROM 'Gefrierschrank'
    OR (SELECT data->>'defaultLocationId' FROM public.household_items WHERE household_id=hid AND id=product) IS DISTINCT FROM loc
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id='soup') IS DISTINCT FROM soup
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='stock') <> 2
    OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND kind IN ('log','cat')) THEN
    RAISE EXCEPTION 'Movement changed quantities, identity, default location or meals';
  END IF;
  BEGIN
    PERFORM public.move_normalized_stock_to_freezer(hid,gen_random_uuid(),
      req||jsonb_build_object('stockId','another-peas','expectedLocationId',another));
    RAISE EXCEPTION 'Conflicting freezer placements silently merged';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.move_normalized_stock_to_freezer(hid,move_op,req||'{"freezerBoxId":"freezer-box:b"}');
    RAISE EXCEPTION 'Stale placement request overwrote a newer move';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  PERFORM public.move_normalized_stock_to_freezer(hid,move_op,req||jsonb_build_object(
    'freezerBoxId','freezer-box:b','expectedLocationId',freezer_location_id,'expectedFreezerBoxId','freezer-box:a'));
  receipt := public.move_normalized_stock_to_freezer(hid,first_op,req);
  IF receipt->'replayed' IS DISTINCT FROM 'true'::jsonb
    OR (SELECT data->>'freezerBoxId' FROM public.household_items WHERE household_id=hid AND id='pantry-peas')
       IS DISTINCT FROM 'freezer-box:b' THEN
    RAISE EXCEPTION 'Replay undid a more recent box move';
  END IF;
END;
$test$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: v2 freezer moves preserve stock and portions, reject stale/foreign/double placements and replay safely' AS result;
