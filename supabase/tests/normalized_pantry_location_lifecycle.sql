-- Disposable DB only. Uses two existing fictional test users; all changes roll back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid;
  peer_id uuid;
  hid uuid := gen_random_uuid();
  legacy_hid uuid := gen_random_uuid();
  foreign_hid uuid := gen_random_uuid();
  create_op uuid := gen_random_uuid();
  delete_op uuid := gen_random_uuid();
  created text := 'loc-'||create_op::text;
  stock_loc text := 'loc-'||gen_random_uuid();
  category_loc text := 'loc-'||gen_random_uuid();
  product_loc text := 'loc-'||gen_random_uuid();
  furniture_loc text := 'loc-'||gen_random_uuid();
  freezer_loc text := 'loc-'||gen_random_uuid();
  product_id text := 'product-'||gen_random_uuid();
  category_id text := 'cat-'||gen_random_uuid();
  blocked record;
  receipt jsonb;
  deletion jsonb;
  create_request jsonb := '{"mode":"create","name":"Café y té"}';
  delete_request jsonb;
BEGIN
  SELECT id INTO STRICT owner_id FROM auth.users ORDER BY id LIMIT 1;
  SELECT id INTO STRICT peer_id FROM auth.users WHERE id<>owner_id ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by)
    SELECT id,'Fictional pantry lifecycle',upper(substr(replace(id::text,'-',''),1,10)),owner_id
    FROM unnest(ARRAY[hid,legacy_hid,foreign_hid]) AS x(id);
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES(hid,owner_id,'owner'),(hid,peer_id,'member'),(legacy_hid,owner_id,'owner'),(foreign_hid,peer_id,'member');

  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data)
    SELECT hid,id,'location',jsonb_build_object('id',id,'type','custom','customName',label)
    FROM (VALUES(stock_loc,'Stock shelf'),(category_loc,'Category default'),(product_loc,'Product default'),
      (furniture_loc,'Mapped cabinet'),(freezer_loc,'Gefrierschrank')) AS locations(id,label);
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,category_id,'category',jsonb_build_object('id',category_id,'name','Staples','defaultLocationId',category_loc)),
    (hid,product_id,'product',jsonb_build_object('id',product_id,'name','Test rice','ean','','defaultLocationId',product_loc,
      'categoryId',category_id,'stockUnit','packages','packSize',null,'packUnit',null)),
    (hid,'fixture-stock','stock',jsonb_build_object('id','fixture-stock','productId',product_id,
      'locationId',stock_loc,'closed',0,'opened',0,'min',0,'openedRemaining',null)),
    (hid,'kitchen-layout:household','kitchen_layout',jsonb_build_object('id','kitchen-layout:household',
      'walls',jsonb_build_array(jsonb_build_object('id','wall-a','name','Wall','width',12,'height',8,'furniture',
        jsonb_build_array(jsonb_build_object('id','cab-a','name','Cupboard','locationId',furniture_loc,
          'type','lower-cabinet','color','#AABBCC','x',0,'y',1,'width',3,'height',3))))));
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  IF has_function_privilege('anon','public.manage_normalized_pantry_location(uuid,uuid,jsonb)','EXECUTE') OR
    NOT has_function_privilege('authenticated','public.manage_normalized_pantry_location(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected grants';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.manage_normalized_pantry_location(foreign_hid,gen_random_uuid(),create_request);
    RAISE EXCEPTION 'Non-member write allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.manage_normalized_pantry_location(legacy_hid,gen_random_uuid(),create_request);
    RAISE EXCEPTION 'Legacy storage accepted';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  BEGIN
    PERFORM public.manage_normalized_pantry_location(hid,gen_random_uuid(),'{"mode":"create","name":"gefrierschrank"}');
    RAISE EXCEPTION 'Reserved name accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;

  receipt := public.manage_normalized_pantry_location(hid,create_op,create_request);
  IF receipt->>'locationId' IS DISTINCT FROM created OR receipt->'replayed' IS DISTINCT FROM 'false' OR
    public.manage_normalized_pantry_location(hid,create_op,create_request) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Creation receipt or replay invalid';
  END IF;
  BEGIN
    PERFORM public.manage_normalized_pantry_location(hid,gen_random_uuid(),'{"mode":"create","name":"café y té"}');
    RAISE EXCEPTION 'Duplicate location name accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.manage_normalized_pantry_location(hid,gen_random_uuid(),
      jsonb_build_object('mode','delete','locationId',created,'expectedName','Stale name'));
    RAISE EXCEPTION 'Stale name accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  FOR blocked IN SELECT * FROM (VALUES (stock_loc,'Stock shelf'),(category_loc,'Category default'),
    (product_loc,'Product default'),(furniture_loc,'Mapped cabinet')) AS v(id,label) LOOP
    BEGIN
      PERFORM public.manage_normalized_pantry_location(hid,gen_random_uuid(),
        jsonb_build_object('mode','delete','locationId',blocked.id,'expectedName',blocked.label));
      RAISE EXCEPTION 'Deleted a referenced location: %',blocked.label;
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  END LOOP;
  BEGIN
    PERFORM public.manage_normalized_pantry_location(hid,gen_random_uuid(),
      jsonb_build_object('mode','delete','locationId',freezer_loc,'expectedName','Gefrierschrank'));
    RAISE EXCEPTION 'Deleted freezer marker';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;

  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  IF (SELECT data->>'customName' FROM public.household_items WHERE household_id=hid AND id=created)
      IS DISTINCT FROM 'Café y té' THEN
    RAISE EXCEPTION 'Peer did not see the created location';
  END IF;
  delete_request := jsonb_build_object('mode','delete','locationId',created,'expectedName','Café y té');
  deletion := public.manage_normalized_pantry_location(hid,delete_op,delete_request);
  IF deletion->>'mode' IS DISTINCT FROM 'delete' OR deletion->>'locationId' IS DISTINCT FROM created OR
    public.manage_normalized_pantry_location(hid,delete_op,delete_request) IS DISTINCT FROM deletion||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Delete receipt or replay invalid';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  PERFORM public.manage_normalized_pantry_location(hid,create_op,create_request);
  IF EXISTS (SELECT 1 FROM public.household_items WHERE household_id=hid AND id=created) OR
    (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='location')<>5 THEN
    RAISE EXCEPTION 'Replay resurrected deletion or deleted another location';
  END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.inventory_operations WHERE household_id=hid)<>2 OR
    EXISTS (SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=hid) THEN
    RAISE EXCEPTION 'Unexpected ledger count or orphan transaction marker';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: v2 pantry location lifecycle, references, isolation and replay' AS result;
