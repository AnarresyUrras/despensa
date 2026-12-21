-- Disposable test database only; fictional records and all writes rolled back.
BEGIN;
DO $test$
DECLARE
  actor uuid;
  peer uuid;
  legacy_hid uuid := gen_random_uuid();
  normalized_hid uuid := gen_random_uuid();
  foreign_hid uuid := gen_random_uuid();
  loc text := 'loc-'||gen_random_uuid();
  second_loc text := 'loc-'||gen_random_uuid();
  freezer_loc text := 'loc-'||gen_random_uuid();
  product_id text := 'product-'||gen_random_uuid();
  category_id text := 'cat-'||gen_random_uuid();
  op uuid := gen_random_uuid();
  old_stock jsonb := jsonb_build_object('id','fixture-stock','productId',product_id,'locationId',loc,
    'closed',2,'opened',1,'openedRemaining',null,'min',0);
  old_product jsonb := jsonb_build_object('id',product_id,'name','Fictional rice','ean','','defaultLocationId',loc,
    'categoryId',category_id,'stockUnit','packages','packSize',null,'packUnit',null);
  old_category jsonb := jsonb_build_object('id',category_id,'name','Dry goods','defaultLocationId',loc);
  old_layout jsonb := jsonb_build_object('id','kitchen-layout:household','walls',jsonb_build_array(
    jsonb_build_object('id','wall-a','name','Wall A','width',12,'height',8,'furniture',jsonb_build_array(
      jsonb_build_object('id','cab-a','name','Cabinet 2','locationId',loc,'type','lower-cabinet','color','#AABBCC','x',0,'y',1,'width',3,'height',3)))));
  legacy_layout jsonb := jsonb_set(old_layout,'{walls,0,furniture,0,locationId}','"cat-a"'::jsonb);
  request jsonb := jsonb_build_object('locationId',loc,'expectedName','Schrank 1','name','Dry shelf');
  legacy_request jsonb := '{"locationId":"cat-a","expectedName":"Schrank 1","name":"Pantry shelf"}';
  r jsonb;
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  SELECT id INTO STRICT peer FROM auth.users WHERE id<>actor ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by)
    SELECT id,'Fictional location rename',upper(substr(replace(id::text,'-',''),1,10)),actor
    FROM unnest(ARRAY[legacy_hid,normalized_hid,foreign_hid]) AS x(id);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES
    (legacy_hid,actor,'owner'),(normalized_hid,actor,'owner'),(legacy_hid,peer,'member'),
    (normalized_hid,peer,'member'),(foreign_hid,peer,'owner');
  IF has_function_privilege('anon','public.rename_normalized_pantry_location(uuid,uuid,jsonb)','EXECUTE') OR
    has_function_privilege('service_role','public.rename_pantry_location(uuid,uuid,jsonb)','EXECUTE') OR
    has_function_privilege('authenticated','public._rename_pantry_location(uuid,uuid,jsonb,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected rename grants';
  END IF;

  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (legacy_hid,'cat-a','cat','{"id":"cat-a","name":"Schrank 1"}'),
    (legacy_hid,'cat-b','cat','{"id":"cat-b","name":"Keller"}'),
    (legacy_hid,'legacy-stock','stock','{"id":"legacy-stock","name":"Fictional rice","location":"Despensa","unit":"Packungen","closed":2,"opened":0}'),
    (legacy_hid,'legacy-catalog','catalog','{"id":"legacy-catalog","name":"Fictional rice","defaultLocation":"Schrank 1","unit":"g","priceHistory":[]}'),
    (legacy_hid,'kitchen-layout:household','kitchen_layout',legacy_layout);
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=normalized_hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(normalized_hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (normalized_hid,loc,'location',jsonb_build_object('id',loc,'type','cabinet','number',1,'customName',null)),
    (normalized_hid,second_loc,'location',jsonb_build_object('id',second_loc,'type','custom','customName','Keller')),
    (normalized_hid,freezer_loc,'location',jsonb_build_object('id',freezer_loc,'type','custom','customName','Gefrierschrank')),
    (normalized_hid,category_id,'category',old_category),
    (normalized_hid,product_id,'product',old_product),
    (normalized_hid,'fixture-stock','stock',old_stock),
    (normalized_hid,'kitchen-layout:household','kitchen_layout',old_layout);
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=normalized_hid;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE public.household_items SET data=data||'{"customName":"Unprotected"}' WHERE household_id=normalized_hid AND id=loc;
    RAISE EXCEPTION 'Generic v2 writer bypassed protection';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  BEGIN
    PERFORM public.rename_normalized_pantry_location(foreign_hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Non-member rename accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.rename_pantry_location(normalized_hid,gen_random_uuid(),legacy_request);
    RAISE EXCEPTION 'Wrong storage version accepted';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  BEGIN
    PERFORM public.rename_normalized_pantry_location(normalized_hid,gen_random_uuid(),request||'{"name":""}');
    RAISE EXCEPTION 'Blank name accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN
    PERFORM public.rename_normalized_pantry_location(normalized_hid,gen_random_uuid(),request||'{"name":"kELLER"}');
    RAISE EXCEPTION 'Duplicate name accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.rename_normalized_pantry_location(normalized_hid,gen_random_uuid(),
      jsonb_build_object('locationId',freezer_loc,'expectedName','Gefrierschrank','name','New freezer'));
    RAISE EXCEPTION 'Frozen-stock marker renamed';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN
    PERFORM public.rename_normalized_pantry_location(normalized_hid,gen_random_uuid(),request||'{"name":"Gefrierschrank"}');
    RAISE EXCEPTION 'Reserved name accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  r := public.rename_normalized_pantry_location(normalized_hid,op,request);
  IF r->'replayed' IS DISTINCT FROM 'false' OR r->'records' IS DISTINCT FROM jsonb_build_array(jsonb_build_object('id',loc,'kind','location'))
    OR public.rename_normalized_pantry_location(normalized_hid,op,request) IS DISTINCT FROM r||'{"replayed":true}' THEN
    RAISE EXCEPTION 'Incorrect v2 rename receipt/replay';
  END IF;
  BEGIN
    PERFORM public.rename_normalized_pantry_location(normalized_hid,gen_random_uuid(),request||'{"name":"Stale write"}');
    RAISE EXCEPTION 'Concurrent rename overwritten';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.rename_normalized_pantry_location(normalized_hid,op,request||'{"name":"Different payload"}');
    RAISE EXCEPTION 'Operation reused with different input';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  r := public.rename_pantry_location(legacy_hid,gen_random_uuid(),legacy_request);
  IF jsonb_array_length(r->'records')<>3 THEN RAISE EXCEPTION 'Legacy references not acknowledged'; END IF;
  -- Another member reads the same persisted state, not the submitting client's draft.
  PERFORM set_config('request.jwt.claim.sub',peer::text,true);
  IF (SELECT data FROM public.household_items WHERE household_id=normalized_hid AND id=loc)
       IS DISTINCT FROM jsonb_build_object('id',loc,'type','cabinet','number',1,'customName','Dry shelf') OR
     (SELECT data FROM public.household_items WHERE household_id=normalized_hid AND id='fixture-stock') IS DISTINCT FROM old_stock OR
     (SELECT data FROM public.household_items WHERE household_id=normalized_hid AND id=product_id) IS DISTINCT FROM old_product OR
     (SELECT data FROM public.household_items WHERE household_id=normalized_hid AND id=category_id) IS DISTINCT FROM old_category OR
     (SELECT data FROM public.household_items WHERE household_id=normalized_hid AND id=old_layout->>'id') IS DISTINCT FROM old_layout THEN
    RAISE EXCEPTION 'V2 rename changed an association or was not shared';
  END IF;
  IF (SELECT data->>'name' FROM public.household_items WHERE household_id=legacy_hid AND id='cat-a') IS DISTINCT FROM 'Pantry shelf' OR
     (SELECT data->>'location' FROM public.household_items WHERE household_id=legacy_hid AND id='legacy-stock') IS DISTINCT FROM 'Pantry shelf' OR
     (SELECT data->>'defaultLocation' FROM public.household_items WHERE household_id=legacy_hid AND id='legacy-catalog') IS DISTINCT FROM 'Pantry shelf' OR
     (SELECT data FROM public.household_items WHERE household_id=legacy_hid AND id=legacy_layout->>'id') IS DISTINCT FROM legacy_layout THEN
    RAISE EXCEPTION 'Legacy rename lost a live reference';
  END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.inventory_operations WHERE household_id IN (legacy_hid,normalized_hid))<>2 OR
     EXISTS (SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=normalized_hid) THEN
    RAISE EXCEPTION 'Lost idempotency ledger or orphan authorization marker';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: pantry location rename preserves identity, references, household isolation and v2 write protection' AS result;
