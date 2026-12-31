-- Disposable synthetic fixture; all rows roll back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid(); outsider_id uuid:=gen_random_uuid(); hid uuid;
  a text; b text; c text; source_id text; target_id text; product_id text;
  source_obs jsonb; target_obs jsonb; request jsonb; result jsonb; before_product jsonb;
  op uuid:=gen_random_uuid(); before_stock jsonb;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) THEN RAISE EXCEPTION 'Use empty isolated test database'; END IF;
  INSERT INTO auth.users(id,aud,role,email) VALUES
    (owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
    (outsider_id,'authenticated','authenticated',outsider_id||'@example.invalid');
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  hid:=public.create_normalized_household('Fictional pantry relocation');
  a:=public.manage_normalized_pantry_location(hid,gen_random_uuid(),'{"mode":"create","name":"Fixture shelf A"}')->>'locationId';
  b:=public.manage_normalized_pantry_location(hid,gen_random_uuid(),'{"mode":"create","name":"Fixture shelf B"}')->>'locationId';
  c:=public.manage_normalized_pantry_location(hid,gen_random_uuid(),'{"mode":"create","name":"Fixture shelf C"}')->>'locationId';
  result:=public.create_normalized_manual_stock(hid,gen_random_uuid(),jsonb_build_object(
    'name','Fixture rice','ean','','locationId',a,'freezerLayoutId',NULL,'freezerBoxId',NULL,
    'stockUnit','packages','packSize',400,'packUnit','g','closed',3,'opened',2,
    'openedRemaining',500,'remainingEstimated',true,'min',0,'expiry','2027-01-01'));
  source_id:=result->>'stockId'; product_id:=result->>'productId';
  SELECT data INTO before_product FROM public.household_items WHERE household_id=hid AND id=product_id;
  source_obs:=jsonb_build_object('name','Fixture rice','productId',product_id,'locationId',a,'freezerBoxId',NULL,
    'packSize',400,'packUnit','g','stockUnit','packages','closed',3,'opened',2,
    'openedRemaining',500,'remainingEstimated',true,'min',0,'expiry','2027-01-01','notes','');
  request:=jsonb_build_object('stockId',source_id,'expected',source_obs,'locationId',b,'destination',NULL,
    'closed',1,'opened',1,'openedRemaining',200);

  -- Invalid split would lose or invent measured content.
  BEGIN
    PERFORM public.move_normalized_pantry_stock(hid,gen_random_uuid(),request||'{"openedRemaining":10}');
    RAISE EXCEPTION 'Invalid split accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  result:=public.move_normalized_pantry_stock(hid,op,request);
  target_id:=result->>'destinationStockId';
  IF target_id<>'stock-'||op::text OR result->'sourceDeleted'<>'false'::jsonb OR
     public.move_normalized_pantry_stock(hid,op,request) IS DISTINCT FROM result||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Bad partial transfer or replay';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=source_id AND data @> '{"closed":2,"opened":1,"openedRemaining":300,"remainingEstimated":true}')
    OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=target_id AND data @> '{"closed":1,"opened":1,"openedRemaining":200,"remainingEstimated":true}') THEN
    RAISE EXCEPTION 'Split did not conserve contents';
  END IF;
  BEGIN
    PERFORM public.move_normalized_pantry_stock(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Stale source accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.move_normalized_pantry_stock(hid,op,request||'{"closed":2}');
    RAISE EXCEPTION 'Changed replay accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  source_obs:=source_obs||'{"closed":2,"opened":1,"openedRemaining":300}'::jsonb;
  target_obs:=source_obs||jsonb_build_object('locationId',b,'closed',1,'opened',1,'openedRemaining',200);
  request:=jsonb_build_object('stockId',source_id,'expected',source_obs,'locationId',b,
    'destination',jsonb_build_object('stockId',target_id,'expected',target_obs),'closed',2,'opened',1,'openedRemaining',300);
  BEGIN
    PERFORM public.move_normalized_pantry_stock(hid,gen_random_uuid(),jsonb_set(request,'{destination,expected,closed}','99'));
    RAISE EXCEPTION 'Stale destination accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  result:=public.move_normalized_pantry_stock(hid,gen_random_uuid(),request);
  IF result->'sourceDeleted'<>'true'::jsonb OR result->>'destinationStockId'<>target_id
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=source_id)
    OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=target_id AND data @> '{"closed":3,"opened":2,"openedRemaining":500,"remainingEstimated":true}') THEN
    RAISE EXCEPTION 'Compatible merge did not conserve stock';
  END IF;
  target_obs:=target_obs||'{"closed":3,"opened":2,"openedRemaining":500}'::jsonb;
  request:=jsonb_build_object('stockId',target_id,'expected',target_obs,'locationId',c,'destination',NULL,
    'closed',3,'opened',2,'openedRemaining',500);
  PERFORM set_config('request.jwt.claim.sub',outsider_id::text,true);
  BEGIN
    PERFORM public.move_normalized_pantry_stock(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Outsider moved stock';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  result:=public.move_normalized_pantry_stock(hid,gen_random_uuid(),request);
  IF result->>'destinationStockId'<>target_id OR result->'sourceDeleted'<>'false'::jsonb
    OR NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id=target_id AND data->>'locationId'=c)
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=product_id) IS DISTINCT FROM before_product
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='stock')<>1
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid AND kind='log' AND data->>'type'='move')<>3
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND kind='purchase') THEN
    RAISE EXCEPTION 'Full move changed identity, product, or history';
  END IF;
  -- Prepare a second product with a protected source threshold and an
  -- occupied destination; a full merge must not discard the threshold.
  result:=public.create_normalized_manual_stock(hid,gen_random_uuid(),jsonb_build_object(
    'name','Fixture threshold','ean','','locationId',a,'freezerLayoutId',NULL,'freezerBoxId',NULL,
    'stockUnit','packages','packSize',400,'packUnit','g','closed',2,'opened',0,
    'openedRemaining',NULL,'remainingEstimated',false,'min',1,'expiry',''));
  source_id:=result->>'stockId'; product_id:=result->>'productId';
  result:=public.create_existing_normalized_stock(hid,gen_random_uuid(),jsonb_build_object(
    'productId',product_id,'locationId',b,'stockUnit','packages','packSize',400,'packUnit','g',
    'closed',1,'opened',0,'openedRemaining',NULL,'remainingEstimated',false,'min',0,'expiry',''));
  target_id:=result->>'stockId';
  source_obs:=jsonb_build_object('name','Fixture threshold','productId',product_id,'locationId',a,'freezerBoxId',NULL,
    'packSize',400,'packUnit','g','stockUnit','packages','closed',2,'opened',0,
    'openedRemaining',NULL,'remainingEstimated',false,'min',1,'expiry','','notes','');
  target_obs:=source_obs||jsonb_build_object('locationId',b,'closed',1,'min',0);
  request:=jsonb_build_object('stockId',source_id,'expected',source_obs,'locationId',b,
    'destination',jsonb_build_object('stockId',target_id,'expected',target_obs),'closed',2,'opened',0,'openedRemaining',NULL);
  SELECT jsonb_agg(data ORDER BY id) INTO before_stock FROM public.household_items WHERE household_id=hid AND kind='stock';
  BEGIN
    PERFORM public.move_normalized_pantry_stock(hid,gen_random_uuid(),request);
    RAISE EXCEPTION 'Source threshold silently discarded';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  IF (SELECT jsonb_agg(data ORDER BY id) FROM public.household_items WHERE household_id=hid AND kind='stock') IS DISTINCT FROM before_stock THEN
    RAISE EXCEPTION 'Rejected merge changed stock';
  END IF;
  RESET ROLE;
  IF has_function_privilege('anon','public.move_normalized_pantry_stock(uuid,uuid,jsonb)','EXECUTE') OR
    NOT has_function_privilege('authenticated','public.move_normalized_pantry_stock(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('service_role','public.move_normalized_pantry_stock(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Bad transfer ACL';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: pantry move, split conservation, safe merge, replay, stale state, identity and authorization';
