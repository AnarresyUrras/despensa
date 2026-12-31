-- #341 disposable synthetic rollback fixture, never run in production.
BEGIN;
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid(); outsider_id uuid:=gen_random_uuid(); hid uuid;
  lid text; pid text:='product-'||gen_random_uuid(); retailer text:='retailer-'||gen_random_uuid();
  purchase_id text:=gen_random_uuid()::text; second_id text:=gen_random_uuid()::text;
  op uuid:=gen_random_uuid(); original jsonb; second_original jsonb; next_record jsonb;
  request jsonb; result jsonb; rows_before jsonb; product_before jsonb; stocks jsonb; today text:=to_char(now() AT TIME ZONE 'Europe/Berlin','YYYY-MM-DD');
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) THEN RAISE EXCEPTION 'Use empty isolated test database'; END IF;
  INSERT INTO auth.users(id,aud,role,email) VALUES
    (owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
    (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  hid:=public.create_normalized_household('Fictional package corrections');
  lid:=public.manage_normalized_pantry_location(hid,gen_random_uuid(),'{"mode":"create","name":"Fixture drinks"}')->>'locationId';
  PERFORM public.register_normalized_purchase(hid,gen_random_uuid(),jsonb_build_object(
    'id',purchase_id,'date',today,'store','Fixture market','retailerId',retailer,'createRetailer',true,
    'currency','EUR','totalCents',396,'couponCents',0,
    'newProducts',jsonb_build_array(jsonb_build_object('id',pid,'name','Fixture bottle','categoryId',NULL,'ean','','stockUnit','packages')),
    'lines',jsonb_build_array(jsonb_build_object('id','row-1','description','Fixture bottle','productId',pid,
      'locationId',lid,'packageCount',4,'packSize',1000,'packUnit','ml','amountCents',396,'onOffer',false))));
  -- Legitimate alternate sizes can exist after a catalog size correction.
  SELECT data INTO product_before FROM public.household_items WHERE household_id=hid AND id=pid;
  SELECT jsonb_agg(data ORDER BY id COLLATE "C") INTO stocks FROM public.household_items
    WHERE household_id=hid AND kind='stock' AND data->>'productId'=pid;
  PERFORM public.mutate_normalized_catalog_offer(hid,gen_random_uuid(),jsonb_build_object(
    'id',pid,'expectedProduct',product_before,'product',product_before||'{"packSize":750}'::jsonb,
    'expectedOffer',NULL,'offer',NULL,'expectedStocks',stocks));
  PERFORM public.register_normalized_purchase(hid,gen_random_uuid(),jsonb_build_object(
    'id',second_id,'date',today,'store','Fixture market','retailerId',retailer,'createRetailer',false,
    'currency','EUR','totalCents',400,'couponCents',0,
    'lines',jsonb_build_array(jsonb_build_object('id','row-2','description','Fixture bottle genuine size','productId',pid,
      'locationId',lid,'packageCount',2,'packSize',750,'packUnit','ml','amountCents',400,'onOffer',false))));
  SELECT data INTO original FROM public.household_items WHERE household_id=hid AND id=purchase_id;
  SELECT data INTO second_original FROM public.household_items WHERE household_id=hid AND id=second_id;
  SELECT jsonb_agg(data ORDER BY id COLLATE "C") INTO rows_before FROM public.household_items
    WHERE household_id=hid AND kind IN ('stock','log','product');
  request:=jsonb_build_object('productId',pid,'purchases',jsonb_build_array(
    jsonb_build_object('expected',original,'changes',jsonb_build_array(jsonb_build_object('id','row-1','packSize',500,'packUnit','ml')))));
  BEGIN
    PERFORM public.correct_normalized_purchase_packages(hid,gen_random_uuid(),request||'{"purchases":[]}');
    RAISE EXCEPTION 'Empty selection accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.correct_normalized_purchase_packages(hid,gen_random_uuid(),jsonb_set(request,'{purchases,0,changes,0,packSize}','0'));
    RAISE EXCEPTION 'Zero quantity accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.correct_normalized_purchase_packages(hid,gen_random_uuid(),jsonb_set(request,'{purchases,0,changes,0,amountCents}','1'));
    RAISE EXCEPTION 'Price manipulation accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  BEGIN
    PERFORM public.correct_normalized_purchase_packages(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Outsider changed purchase';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  result:=public.correct_normalized_purchase_packages(hid,op,request);
  IF result->>'productId' IS DISTINCT FROM pid OR result->'records' IS DISTINCT FROM jsonb_build_array(jsonb_build_object('id',purchase_id,'kind','purchase')) THEN
    RAISE EXCEPTION 'Incorrect receipt';
  END IF;
  IF public.correct_normalized_purchase_packages(hid,op,request) IS DISTINCT FROM result||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Replay changed result';
  END IF;
  SELECT data INTO next_record FROM public.household_items WHERE household_id=hid AND id=purchase_id;
  IF next_record IS DISTINCT FROM jsonb_set(original,'{lines,0,packSize}','500')
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=second_id) IS DISTINCT FROM second_original
    OR (SELECT jsonb_agg(data ORDER BY id COLLATE "C") FROM public.household_items
      WHERE household_id=hid AND kind IN ('stock','log','product')) IS DISTINCT FROM rows_before THEN
    RAISE EXCEPTION 'Unselected purchase, paid amount, stock or movement changed';
  END IF;
  BEGIN
    PERFORM public.correct_normalized_purchase_packages(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Stale purchase accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.correct_normalized_purchase_packages(hid,op,jsonb_set(request,'{purchases,0,changes,0,packSize}','600'));
    RAISE EXCEPTION 'Conflicting replay accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM public.void_normalized_expense(hid,gen_random_uuid(),jsonb_build_object('id',second_id,'expected',second_original,'stockAdjustments','[]'::jsonb));
  BEGIN
    PERFORM public.correct_normalized_purchase_packages(hid,gen_random_uuid(),jsonb_build_object('productId',pid,'purchases',
      jsonb_build_array(jsonb_build_object('expected',second_original,'changes',jsonb_build_array(jsonb_build_object('id','row-2','packSize',500,'packUnit','ml'))))));
    RAISE EXCEPTION 'Voided purchase changed';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  RESET ROLE;
  IF (SELECT i.request FROM public.inventory_operations i WHERE household_id=hid AND operation_id=op) IS DISTINCT FROM
    jsonb_build_object('action','correct_normalized_purchase_packages','payload',request) THEN
    RAISE EXCEPTION 'Original purchase was not retained immutably in audit';
  END IF;
  IF has_function_privilege('anon','public.correct_normalized_purchase_packages(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('service_role','public.correct_normalized_purchase_packages(uuid,uuid,jsonb)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.correct_normalized_purchase_packages(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Incorrect historical correction function grants';
  END IF;
  RAISE NOTICE 'PASS: historical package correction CAS, replay, permissions and exact selected measurement';
END;
$test$;
ROLLBACK;

SELECT 'PASS: historical package correction';
