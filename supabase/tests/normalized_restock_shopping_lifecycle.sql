-- Fictional records only. Use a disposable database; all fixture writes roll back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  outside_id uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  v1 uuid := gen_random_uuid();
  loc text := 'loc-'||gen_random_uuid();
  pid text := 'product-'||gen_random_uuid();
  pid2 text := 'product-'||gen_random_uuid();
  sid text := 'stock-'||gen_random_uuid();
  sid2 text := 'stock-'||gen_random_uuid();
  first_op uuid := gen_random_uuid();
  today date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  input jsonb := jsonb_build_object('startDate',(today-3)::text,'quantity',2,'interval',1,'intervalUnit','day',
    'minimumStock',7,'enabled',true,'notificationsEnabled',true);
  stock_before jsonb;
  item jsonb;
  item_after jsonb;
  marker jsonb;
  target jsonb;
  check_request jsonb;
  buy_request jsonb;
  purchase_result jsonb;
  sid_check text;
  check_op uuid := gen_random_uuid();
  purchase_op uuid := gen_random_uuid();
  rule jsonb;
  request_data jsonb;
  second_request jsonb;
  result_data jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
  SELECT u,'authenticated','authenticated',u||'@example.invalid' FROM unnest(ARRAY[owner_id,peer_id,outside_id]) u;
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'Fictional restock v2',upper(substr(replace(hid::text,'-',''),1,10)),owner_id),
    (v1,'Fictional restock v1',upper(substr(replace(v1::text,'-',''),1,10)),owner_id);
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES(hid,owner_id,'owner'),(hid,peer_id,'member'),(v1,owner_id,'owner');
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,loc,'location',jsonb_build_object('id',loc,'type','cabinet','number',1,'customName',NULL)),
    (hid,pid,'product',jsonb_build_object('id',pid,'name','Fixture beans','ean','','categoryId',NULL,
      'defaultLocationId',loc,'stockUnit','cans','packSize',400,'packUnit','g')),
    (hid,pid2,'product',jsonb_build_object('id',pid2,'name','Fixture oats','ean','','categoryId',NULL,
      'defaultLocationId',loc,'stockUnit','packages','packSize',400,'packUnit','g')),
    (hid,sid,'stock',jsonb_build_object('id',sid,'productId',pid,'locationId',loc,'closed',3,'opened',0,'min',1)),
    (hid,sid2,'stock',jsonb_build_object('id',sid2,'productId',pid2,'locationId',loc,'closed',1,'opened',0,'min',4));
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;
  SELECT data INTO STRICT stock_before FROM public.household_items WHERE household_id=hid AND id=sid;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  rule := public.save_inventory_consumption_rule_checked(hid,sid,'cans',NULL,input);
  request_data := jsonb_build_object('stockId',sid,'revision',rule->>'revision');
  rule := public.save_inventory_consumption_rule_checked(hid,sid2,'packages',NULL,input);
  second_request := jsonb_build_object('stockId',sid2,'revision',rule->>'revision');

  BEGIN
    PERFORM public.add_normalized_restock_shopping_item(v1,gen_random_uuid(),request_data);
    RAISE EXCEPTION 'A legacy household used the normalized workflow';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  BEGIN
    PERFORM public.add_normalized_restock_shopping_item(hid,gen_random_uuid(),request_data||jsonb_build_object('revision',gen_random_uuid()));
    RAISE EXCEPTION 'A stale rule revision was accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',outside_id::text,true);
  BEGIN
    PERFORM public.add_normalized_restock_shopping_item(hid,gen_random_uuid(),request_data);
    RAISE EXCEPTION 'An outsider added a shared shopping entry';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  result_data:=public.add_normalized_restock_shopping_item(hid,first_op,request_data);
  IF result_data->>'action' IS DISTINCT FROM 'add_normalized_restock_shopping_item'
    OR result_data->>'status' IS DISTINCT FROM 'added'
    OR NOT EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND id='restock:'||first_op
      AND data @> jsonb_build_object('id','restock:'||first_op,'name','Fixture beans','productId',pid,
        'stockId',sid,'qty',2,'unit','cans','done',false)) THEN
    RAISE EXCEPTION 'Expected canonical linked request: %',result_data;
  END IF;
  IF public.add_normalized_restock_shopping_item(hid,first_op,request_data) IS DISTINCT FROM result_data||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Retry did not return the same receipt';
  END IF;
  BEGIN
    PERFORM public.add_restock_shopping_item(hid,first_op,request_data);
    RAISE EXCEPTION 'A different workflow reused the same operation ID';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  SELECT data INTO STRICT item FROM public.household_items WHERE household_id=hid AND id='restock:'||first_op;
  sid_check:='check:'||(item->>'id');
  target:=jsonb_build_object('stockId',sid,'productId',pid,'locationId',loc,'stockUnit','cans');

  check_request:=jsonb_build_object('mode','check','shopping',item,'expectedCheck',NULL,'checked',true);
  result_data:=public.mutate_normalized_restock_shopping_item(hid,check_op,check_request);
  IF result_data->'checked' IS DISTINCT FROM 'true'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=sid) IS DISTINCT FROM stock_before
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=item->>'id') IS DISTINCT FROM item THEN
    RAISE EXCEPTION 'A check changed inventory or marked the physical row as purchased';
  END IF;
  SELECT data INTO STRICT marker FROM public.household_items WHERE household_id=hid AND id=sid_check;
  IF marker->>'checkedFor' IS DISTINCT FROM item->>'id' OR marker->'qty' IS DISTINCT FROM item->'qty' THEN
    RAISE EXCEPTION 'A linked check did not preserve the request identity and quantity';
  END IF;
  IF public.mutate_normalized_restock_shopping_item(hid,check_op,check_request) IS DISTINCT FROM result_data||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Check receipt was not replayed';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  BEGIN
    PERFORM public.mutate_normalized_restock_shopping_item(hid,gen_random_uuid(),check_request);
    RAISE EXCEPTION 'A stale peer check overwrote the latest marker';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  PERFORM public.mutate_normalized_restock_shopping_item(hid,gen_random_uuid(),
    check_request||jsonb_build_object('expectedCheck',marker,'checked',false));
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=sid_check)
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=sid) IS DISTINCT FROM stock_before THEN
    RAISE EXCEPTION 'A peer could not undo a check without stock side effects';
  END IF;
  PERFORM public.mutate_normalized_restock_shopping_item(hid,gen_random_uuid(),check_request);
  SELECT data INTO STRICT marker FROM public.household_items WHERE household_id=hid AND id=sid_check;

  buy_request:=jsonb_build_object('mode','purchase','shopping',item,'expectedCheck',marker,'target',target,'packages',1);
  BEGIN
    PERFORM public.mutate_normalized_restock_shopping_item(hid,gen_random_uuid(),
      jsonb_set(buy_request,'{target,locationId}',to_jsonb('loc-other'::text)));
    RAISE EXCEPTION 'A stale or unrelated stock destination accepted purchase';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  purchase_result:=public.mutate_normalized_restock_shopping_item(hid,purchase_op,buy_request);
  SELECT data INTO STRICT item_after FROM public.household_items WHERE household_id=hid AND id=item->>'id';
  IF purchase_result->'addedPackages' IS DISTINCT FROM '1'::jsonb
    OR purchase_result->'remainingQuantity' IS DISTINCT FROM '1'::jsonb
    OR item_after IS DISTINCT FROM item||'{"qty":1}'::jsonb
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=sid)
      IS DISTINCT FROM stock_before||'{"closed":4}'::jsonb
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=sid_check) THEN
    RAISE EXCEPTION 'Partial purchase miscounted stock or remainder';
  END IF;
  IF public.mutate_normalized_restock_shopping_item(hid,purchase_op,buy_request)
    IS DISTINCT FROM purchase_result||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Purchase replay did not use original receipt';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  BEGIN
    PERFORM public.mutate_normalized_restock_shopping_item(hid,gen_random_uuid(),buy_request);
    RAISE EXCEPTION 'A stale peer silently reapplied a credited purchase';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  purchase_result:=public.mutate_normalized_restock_shopping_item(hid,gen_random_uuid(),
    buy_request||jsonb_build_object('shopping',item_after,'expectedCheck',NULL,'packages',2));
  IF purchase_result->'remainingQuantity' IS DISTINCT FROM '0'::jsonb
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id IN (sid_check,item->>'id'))
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=sid)
      IS DISTINCT FROM stock_before||'{"closed":6}'::jsonb
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log')<>2
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='purchase') THEN
    RAISE EXCEPTION 'Full purchase should credit once, remove the row and record no expense';
  END IF;
  RESET ROLE;
  RAISE NOTICE 'PASS: v2 restock lifecycle with reversible checks and idempotent purchases';
END;
$test$;
ROLLBACK;
