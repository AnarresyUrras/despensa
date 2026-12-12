-- Disposable TEST database only. All fictional fixtures roll back.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  other_hid uuid := gen_random_uuid();
  product_op uuid := gen_random_uuid();
  recipe_op uuid := gen_random_uuid();
  edit_op uuid := gen_random_uuid();
  bad_op uuid := gen_random_uuid();
  product_id text := 'product:'||product_op::text;
  recipe_id text := 'recipe:'||recipe_op::text;
  product_payload jsonb := '{"domainVersion":2,"kind":"product","id":null,"expected":null,"changes":{"name":"Fictional beans","unit":"Dosen","min":2,"ean":""}}';
  recipe_payload jsonb;
  original_recipe jsonb;
  original_product jsonb;
  edit_payload jsonb;
  receipt jsonb;
  before_rows jsonb;
BEGIN
  IF NOT has_function_privilege('authenticated','public.save_domain_master_data(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('anon','public.save_domain_master_data(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('service_role','public.save_domain_master_data(uuid,uuid,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'Unexpected privileges'; END IF;
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'DOMAIN-01 fictional metadata',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor),
    (other_hid,'DOMAIN-01 fictional other',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  UPDATE public.household_domain_versions SET domain_version=2 WHERE household_id=hid;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','email','fictional@example.invalid')::text,true);
  BEGIN PERFORM public.save_domain_master_data(other_hid,gen_random_uuid(),product_payload); RAISE EXCEPTION 'Nonmember accepted'; EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(other_hid,actor,'owner');
  BEGIN PERFORM public.save_domain_master_data(other_hid,gen_random_uuid(),product_payload); RAISE EXCEPTION 'Legacy household accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
  RAISE NOTICE 'PASS 01: permissions and version';
  receipt := public.save_domain_master_data(hid,product_op,product_payload);
  IF receipt->'records' IS DISTINCT FROM jsonb_build_array(jsonb_build_object('id',product_id,'kind','product'))
    OR NOT EXISTS (SELECT 1 FROM public.household_items i WHERE i.household_id=hid AND i.id=product_id AND i.data->>'name'='Fictional beans')
    OR EXISTS (SELECT 1 FROM public.household_items i WHERE i.household_id=hid AND i.kind='stock_batch') THEN RAISE EXCEPTION 'Product creation failed'; END IF;
  IF public.save_domain_master_data(hid,product_op,product_payload)->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Replay failed'; END IF;
  BEGIN PERFORM public.save_domain_master_data(hid,product_op,jsonb_set(product_payload,'{changes,min}','3')); RAISE EXCEPTION 'Changed replay accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  RAISE NOTICE 'PASS 02: independent product and idempotence';
  recipe_payload := jsonb_build_object('domainVersion',2,'kind','recipe','id',NULL,'expected',NULL,'changes',jsonb_build_object('name','Fictional soup','category','','recipeText','Cook','recipeUrl','','ingredients',jsonb_build_array(jsonb_build_object('productId',product_id,'name','Beans','qty',2,'unit','Dosen'))));
  PERFORM public.save_domain_master_data(hid,recipe_op,recipe_payload);
  IF EXISTS (SELECT 1 FROM public.household_items i WHERE i.household_id=hid AND i.kind='cooked_batch') THEN RAISE EXCEPTION 'Unexpected cooked batch'; END IF;
  -- Simulate migrated attachment and unknown metadata without actual storage access.
  UPDATE public.household_domain_versions SET cooking_txid=pg_current_xact_id() WHERE household_id=hid;
  UPDATE public.household_items i SET data=i.data||'{"photoPath":"fictional/photo","pdfPath":"fictional/pdf","unknown":{"keep":true}}'::jsonb WHERE i.household_id=hid AND i.id=recipe_id;
  UPDATE public.household_domain_versions SET cooking_txid=NULL WHERE household_id=hid;
  SELECT i.data INTO STRICT original_recipe FROM public.household_items i WHERE i.household_id=hid AND i.id=recipe_id;
  edit_payload := jsonb_build_object('domainVersion',2,'kind','recipe','id',recipe_id,'expected',original_recipe,'changes',jsonb_build_object('recipeText','Cook slowly'));
  PERFORM public.save_domain_master_data(hid,edit_op,edit_payload);
  IF (SELECT i.data FROM public.household_items i WHERE i.household_id=hid AND i.id=recipe_id) IS DISTINCT FROM (original_recipe||'{"recipeText":"Cook slowly"}'::jsonb) THEN RAISE EXCEPTION 'Metadata lost'; END IF;
  BEGIN PERFORM public.save_domain_master_data(hid,gen_random_uuid(),edit_payload); RAISE EXCEPTION 'Stale edit accepted'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  RAISE NOTICE 'PASS 03: recipe without portions, metadata preservation and stale edit';
  SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) INTO before_rows FROM public.household_items i WHERE i.household_id=hid;
  BEGIN PERFORM public.save_domain_master_data(hid,bad_op,jsonb_set(recipe_payload,'{changes,ingredients,0,productId}','"absent"')); RAISE EXCEPTION 'Missing product accepted'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN PERFORM public.save_domain_master_data(hid,bad_op,jsonb_set(recipe_payload,'{changes,ingredients,0,unit}','"Beutel"')); RAISE EXCEPTION 'Incompatible unit accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN PERFORM public.save_domain_master_data(hid,bad_op,jsonb_set(recipe_payload,'{changes,photoPath}','"foreign"')); RAISE EXCEPTION 'Attachment edit accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  IF (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.household_items i WHERE i.household_id=hid) IS DISTINCT FROM before_rows
    OR EXISTS (SELECT 1 FROM public.inventory_operations o WHERE o.household_id=hid AND o.operation_id=bad_op) THEN RAISE EXCEPTION 'Rejected write persisted'; END IF;
  RAISE NOTICE 'PASS 04: invalid references, units and protected fields';
  SELECT i.data INTO STRICT original_product FROM public.household_items i WHERE i.household_id=hid AND i.id=product_id;
  UPDATE public.household_domain_versions SET cooking_txid=pg_current_xact_id() WHERE household_id=hid;
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES(hid,'check:auto:'||product_id,'shopping',jsonb_build_object('id','check:auto:'||product_id,'checkedFor','auto:'||product_id,'name','Beans','auto',true,'done',false,'qty',2,'unit','Dosen','decisionToken','fictional'));
  UPDATE public.household_domain_versions SET cooking_txid=NULL WHERE household_id=hid;
  receipt := public.save_domain_master_data(hid,gen_random_uuid(),jsonb_build_object('domainVersion',2,'kind','product','id',product_id,'expected',original_product,'changes',jsonb_build_object('min',3)));
  IF NOT EXISTS (SELECT 1 FROM public.household_items i WHERE i.household_id=hid AND i.id='check:auto:'||product_id AND i.data->'invalidated'='true'::jsonb)
    OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(receipt->'records') r(value) WHERE r.value->>'id'='check:auto:'||product_id) THEN RAISE EXCEPTION 'Stale shopping check not invalidated'; END IF;
  RAISE NOTICE 'PASS 05: shopping invalidation after master data edit';
  RAISE NOTICE 'DOMAIN-01: master data test groups completed; rolling back';
END;
$test$;
ROLLBACK;
