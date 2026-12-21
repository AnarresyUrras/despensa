-- Disposable DB only: fictional households and rows rolled back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid;
  peer_id uuid;
  hid uuid := gen_random_uuid();
  foreign_hid uuid := gen_random_uuid();
  loc text := 'loc-'||gen_random_uuid();
  other_loc text := 'loc-'||gen_random_uuid();
  prod text := 'product-'||gen_random_uuid();
  op uuid := gen_random_uuid();
  empty_op uuid := gen_random_uuid();
  original jsonb := jsonb_build_object('id','fixture-stock','productId',prod,'locationId',loc,
    'closed',2,'opened',1,'openedRemaining',120,'remainingEstimated',true,'min',1,'expiry','2027-01-02');
  expected jsonb := original-'id'||'{"name":"Fixture rice","stockUnit":"bags","packSize":400,"packUnit":"g","freezerBoxId":null,"notes":""}';
  recipe jsonb := jsonb_build_object('id','fixture-recipe','name','Fixture risotto','date','2027-01-01',
    'portions',0,'small',0,'location','Großer Gefrierschrank',
    'ingredients',jsonb_build_array(jsonb_build_object('name','Rice','qty',100,'unit','g','stockId','fixture-stock','productId',prod)));
  req jsonb := jsonb_build_object('stockId','fixture-stock','expected',expected);
  empty_req jsonb := jsonb_build_object('stockId','fixture-empty','expected',
    expected||'{"closed":0,"opened":0,"openedRemaining":null,"remainingEstimated":false}');
  answer jsonb;
  move jsonb;
BEGIN
  SELECT id INTO STRICT owner_id FROM auth.users ORDER BY id LIMIT 1;
  SELECT id INTO STRICT peer_id FROM auth.users WHERE id<>owner_id ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by)
    SELECT id,'Fictional stock deletion',upper(substr(replace(id::text,'-',''),1,10)),owner_id
    FROM unnest(ARRAY[hid,foreign_hid]) AS x(id);
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES(hid,owner_id,'owner'),(hid,peer_id,'member'),(foreign_hid,peer_id,'owner');
  IF has_function_privilege('anon','public.delete_normalized_stock(uuid,uuid,jsonb)','EXECUTE') OR
    NOT has_function_privilege('authenticated','public.delete_normalized_stock(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected grants';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.delete_normalized_stock(hid,op,req);
    RAISE EXCEPTION 'v1 accepted new operation';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  RESET ROLE;

  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,loc,'location',jsonb_build_object('id',loc,'type','custom','customName','Pantry')),
    (hid,other_loc,'location',jsonb_build_object('id',other_loc,'type','custom','customName','Cellar')),
    (hid,prod,'product',jsonb_build_object('id',prod,'name','Fixture rice','ean','','categoryId',null,
      'defaultLocationId',loc,'stockUnit','bags','packSize',400,'packUnit','g')),
    (hid,'fixture-stock','stock',original),
    (hid,'fixture-other-stock','stock',original||jsonb_build_object('id','fixture-other-stock','locationId',other_loc)),
    (hid,'fixture-empty','stock',original||'{"id":"fixture-empty","closed":0,"opened":0,"openedRemaining":null,"remainingEstimated":false}'),
    (hid,'fixture-rule-stock','stock',original||'{"id":"fixture-rule-stock"}'),
    (hid,'fixture-recipe','meal',recipe),
    (hid,'fixture-completed','shopping',jsonb_build_object('id','fixture-completed','name','Fixture rice',
      'qty',1,'stockId','fixture-stock','productId',prod,'done',true)),
    (hid,'fixture-pending','shopping',jsonb_build_object('id','fixture-pending','name','Fixture rice',
      'qty',1,'stockId','fixture-other-stock','productId',prod,'done',false)),
    (hid,'earlier-motion','log','{"id":"earlier-motion","name":"Fixture rice","type":"in","qty":3,"scope":"stock"}');
  INSERT INTO public.inventory_consumption_rules
    (household_id,stock_id,start_date,quantity,interval_count,interval_unit,minimum_stock,stock_unit,enabled,notifications_enabled,processed_occurrences)
    VALUES(hid,'fixture-rule-stock',CURRENT_DATE,1,1,'day',1,'bags',false,false,0);
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.delete_normalized_stock(foreign_hid,op,req);
    RAISE EXCEPTION 'Non-member accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.delete_normalized_stock(hid,op,req||jsonb_build_object('expected',expected||'{"closed":99}'));
    RAISE EXCEPTION 'Stale stock deletion accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.delete_normalized_stock(hid,gen_random_uuid(),jsonb_build_object('stockId','fixture-other-stock',
      'expected',expected||jsonb_build_object('locationId',other_loc)));
    RAISE EXCEPTION 'Active shopping link was invalidated';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.delete_normalized_stock(hid,gen_random_uuid(),req||'{"stockId":"fixture-rule-stock"}');
    RAISE EXCEPTION 'Historical consumption rule was deleted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  answer := public.delete_normalized_stock(hid,op,req);
  IF answer->'quantity' IS DISTINCT FROM '3'::jsonb OR answer->'replayed' IS DISTINCT FROM 'false' OR
    jsonb_array_length(answer->'records')<>2 OR
    public.delete_normalized_stock(hid,op,req) IS DISTINCT FROM answer||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Wrong deletion receipt or replay';
  END IF;
  BEGIN
    PERFORM public.delete_normalized_stock(hid,op,empty_req);
    RAISE EXCEPTION 'Operation ID accepted for different stock';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  answer := public.delete_normalized_stock(hid,empty_op,empty_req);
  IF answer->'quantity' IS DISTINCT FROM '0'::jsonb OR jsonb_array_length(answer->'records')<>1 THEN
    RAISE EXCEPTION 'Empty stock wrote a movement';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  SELECT data INTO STRICT move FROM public.household_items WHERE household_id=hid AND id='op:'||op;
  IF NOT move @> '{"name":"Fixture rice","qty":3,"type":"out","scope":"stock","location":"Pantry"}' OR
    EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND id IN ('fixture-stock','fixture-empty')) OR
    (SELECT data FROM public.household_items WHERE household_id=hid AND id='fixture-recipe') IS DISTINCT FROM recipe OR
    (SELECT count(*) FROM public.household_items WHERE household_id=hid AND
      id IN (loc,other_loc,prod,'fixture-other-stock','fixture-rule-stock','fixture-pending','fixture-completed','earlier-motion'))<>8 OR
    (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>2 OR
    NOT EXISTS (SELECT 1 FROM public.inventory_consumption_rules WHERE household_id=hid AND stock_id='fixture-rule-stock')
  THEN RAISE EXCEPTION 'Deletion was not shared or modified unrelated data'; END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.inventory_operations WHERE household_id=hid)<>2 OR
    EXISTS (SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=hid) THEN
    RAISE EXCEPTION 'Unexpected operation ledger or orphan marker';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: v2 stock deletion protects dependencies and preserves master data and history' AS result;
