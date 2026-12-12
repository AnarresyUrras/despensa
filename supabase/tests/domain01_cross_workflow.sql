-- DOMAIN-01 (#70): cross-workflow database integration, sequential identities.
-- Run as database administrator ONLY on a disposable test project with two
-- fictional Auth users. All domain migrations must already be installed.
-- These are two actors in ONE transaction, not two concurrent browser sessions.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;
DO $test$
DECLARE
  actors uuid[];
  hid uuid := gen_random_uuid();
  day date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
  plan_date text := (day+1)::text;
  plan_id text := 'plan:'||plan_date;
  old_stock text := 'stock-batch:legacy:101';
  old_batch text := 'cooked-batch:legacy:202';
  purchase_op uuid := gen_random_uuid();
  cook_op uuid := gen_random_uuid();
  consume_op uuid := gen_random_uuid();
  recook_op uuid := gen_random_uuid();
  purchased_batch text := 'stock-batch:'||purchase_op::text;
  new_batch text := 'cooked-batch:'||cook_op::text;
  fixture jsonb := $fixture${"sourceRows":[{"id":"101","kind":"stock","data":{"id":101,"name":"Rice","unit":"Packungen","closed":3,"opened":1,"min":2,"expiry":"2099-01-03","location":"Shelf A","notes":"Original"}},{"id":"202","kind":"meal","data":{"id":202,"name":"Soup","portions":3,"small":1,"date":"2020-01-01","location":"Freezer A","box":"Box A","photoPath":"fictional/photo.png","pdfPath":"fictional/recipe.pdf","ingredients":[{"stockId":101,"name":"Rice","qty":2}],"recipeText":"Cook slowly"}}],"targetRows":[{"id":"101","kind":"product","data":{"name":"Rice","id":"101","unit":"Packungen","min":2}},{"id":"202","kind":"recipe","data":{"name":"Soup","photoPath":"fictional/photo.png","pdfPath":"fictional/recipe.pdf","ingredients":[{"name":"Rice","qty":2,"productId":"101"}],"recipeText":"Cook slowly","id":"202"}},{"id":"cooked-batch:legacy:202","kind":"cooked_batch","data":{"id":"cooked-batch:legacy:202","recipeId":"202","medium":2,"small":1,"preparedOn":"2020-01-01","frozenOn":null,"location":"Freezer A","box":"Box A"}},{"id":"stock-batch:legacy:101","kind":"stock_batch","data":{"id":"stock-batch:legacy:101","productId":"101","closed":3,"opened":1,"location":"Shelf A","expiry":"2099-01-03","notes":"Original"}}],"mappings":[{"legacyKind":"stock","legacyId":"101","entityId":"101","batchId":"stock-batch:legacy:101","unallocatedMetadata":null},{"legacyKind":"meal","legacyId":"202","entityId":"202","batchId":"cooked-batch:legacy:202","unallocatedMetadata":null}]}$fixture$;
  pkg jsonb;
  recipe_before jsonb;
  original_batch jsonb;
  saved_plan jsonb;
  purchase_payload jsonb;
  cooking_payload jsonb;
  consume_payload jsonb;
  receipt jsonb;
  initial_receipt jsonb;
BEGIN
  SELECT array_agg(u.id ORDER BY u.id) INTO actors FROM
    (SELECT id FROM auth.users ORDER BY id LIMIT 2) u;
  IF coalesce(cardinality(actors),0) <> 2 THEN
    RAISE EXCEPTION 'DOMAIN-01 integration requires two fictional Auth users in the test project';
  END IF;
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'DOMAIN-01 fictional cross-workflow',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actors[1]);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actors[1],'owner');
  INSERT INTO public.household_items(household_id,id,kind,data)
    SELECT hid,r.value->>'id',r.value->>'kind',r.value->'data' FROM jsonb_array_elements(fixture->'sourceRows') r(value);
  pkg := jsonb_build_object('householdId',hid,'sourceVersion',1,'targetVersion',2,
    'sourceSnapshot',public._read_domain_migration_source(hid),'targetRows',fixture->'targetRows','mappings',fixture->'mappings');
  receipt := public._apply_domain_migration(hid,pkg);
  IF receipt->'domainVersion' IS DISTINCT FROM '2'::jsonb OR receipt->'replayed' IS DISTINCT FROM 'false'::jsonb
    OR public._apply_domain_migration(hid,pkg)->'replayed' IS DISTINCT FROM 'true'::jsonb
    OR NOT EXISTS(SELECT 1 FROM public.household_domain_migrations m WHERE m.household_id=hid AND m.source_snapshot=pkg->'sourceSnapshot')
    OR EXISTS(SELECT 1 FROM public.household_items i WHERE i.household_id=hid AND i.kind IN ('stock','meal')) THEN
    RAISE EXCEPTION 'Cross-workflow: migration or numeric identity conversion failed';
  END IF;
  SELECT i.data INTO STRICT recipe_before FROM public.household_items i WHERE i.household_id=hid AND i.id='202' AND i.kind='recipe';
  SELECT i.data INTO STRICT original_batch FROM public.household_items i WHERE i.household_id=hid AND i.id=old_batch;
  IF recipe_before->'ingredients'->0->>'productId' IS DISTINCT FROM '101'
    OR recipe_before->>'photoPath' IS DISTINCT FROM 'fictional/photo.png'
    OR recipe_before->>'pdfPath' IS DISTINCT FROM 'fictional/recipe.pdf'
    OR original_batch->'frozenOn' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'Cross-workflow: reference, attachment or unknown date lost';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',actors[2]::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actors[2],'role','authenticated','email','fictional-b@example.invalid')::text,true);
  BEGIN
    PERFORM public.get_household_domain_state(hid);
    RAISE EXCEPTION 'Cross-workflow: nonmember obtained household version';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actors[2],'member');
  PERFORM set_config('request.jwt.claim.sub',actors[1]::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actors[1],'role','authenticated','email','fictional-a@example.invalid')::text,true);
  purchase_payload := '{"domainVersion":2,"productId":"101","quantity":3,"unit":"Packungen","expiry":"2099-02-01","location":"Shelf B","notes":"","shop":"Fictional shop","totalCents":499,"requirementQuantity":null}';
  initial_receipt := public.register_batch_purchase(hid,purchase_op,purchase_payload);
  IF public.register_batch_purchase(hid,purchase_op,purchase_payload) IS DISTINCT FROM initial_receipt||'{"replayed":true}'::jsonb
    OR (SELECT i.data->'closed' FROM public.household_items i WHERE i.household_id=hid AND i.id=purchased_batch) IS DISTINCT FROM '3'::jsonb
    OR (SELECT i.data->'totalCents' FROM public.household_items i WHERE i.household_id=hid AND i.id='purchase:'||purchase_op::text) IS DISTINCT FROM '499'::jsonb
    OR (SELECT i.data->>'expiry' FROM public.household_items i WHERE i.household_id=hid AND i.id=old_stock) IS DISTINCT FROM '2099-01-03'
    OR (SELECT i.data->>'expiry' FROM public.household_items i WHERE i.household_id=hid AND i.id=purchased_batch) IS DISTINCT FROM '2099-02-01' THEN
    RAISE EXCEPTION 'Cross-workflow: purchase or purchase replay failed';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',actors[2]::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actors[2],'role','authenticated','email','fictional-b@example.invalid')::text,true);
  IF public.get_household_domain_state(hid)->'domainVersion' IS DISTINCT FROM '2'::jsonb THEN RAISE EXCEPTION 'Cross-workflow: member B cannot read v2 state'; END IF;
  BEGIN
    PERFORM public.register_batch_purchase(hid,purchase_op,purchase_payload);
    RAISE EXCEPTION 'Cross-workflow: another actor replayed purchase';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  cooking_payload := jsonb_build_object('domainVersion',2,'recipeId','202','cookId',NULL,'medium',3,'small',2,
    'preparedOn',day::text,'frozenOn',day::text,'location','Freezer B','box','Box B');
  initial_receipt := public.complete_batch_cooking(hid,cook_op,cooking_payload);
  IF initial_receipt->'missing' IS DISTINCT FROM '[]'::jsonb
    OR public.complete_batch_cooking(hid,cook_op,cooking_payload) IS DISTINCT FROM initial_receipt||'{"replayed":true}'::jsonb
    OR (SELECT i.data FROM public.household_items i WHERE i.household_id=hid AND i.id=old_batch) IS DISTINCT FROM original_batch
    OR (SELECT i.data->'closed' FROM public.household_items i WHERE i.household_id=hid AND i.id=old_stock) IS DISTINCT FROM '2'::jsonb
    OR (SELECT i.data->'opened' FROM public.household_items i WHERE i.household_id=hid AND i.id=old_stock) IS DISTINCT FROM '0'::jsonb
    OR (SELECT i.data->'closed' FROM public.household_items i WHERE i.household_id=hid AND i.id=purchased_batch) IS DISTINCT FROM '3'::jsonb
    OR (SELECT i.data->'medium' FROM public.household_items i WHERE i.household_id=hid AND i.id=new_batch) IS DISTINCT FROM '3'::jsonb
    OR (SELECT i.data->'small' FROM public.household_items i WHERE i.household_id=hid AND i.id=new_batch) IS DISTINCT FROM '2'::jsonb THEN
    RAISE EXCEPTION 'Cross-workflow: cooking, FEFO or independent portions failed';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',actors[1]::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actors[1],'role','authenticated','email','fictional-a@example.invalid')::text,true);
  PERFORM public.apply_batch_plan_operation(hid,gen_random_uuid(),jsonb_build_object('domainVersion',2,'action','save','date',plan_date,
    'expected',NULL,'recipeId','202','allocations',jsonb_build_array(jsonb_build_object('batchId',old_batch,'medium',1,'small',1))));
  SELECT i.data INTO STRICT saved_plan FROM public.household_items i WHERE i.household_id=hid AND i.id=plan_id;
  PERFORM set_config('request.jwt.claim.sub',actors[2]::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actors[2],'role','authenticated','email','fictional-b@example.invalid')::text,true);
  consume_payload := '{"domainVersion":2,"action":"consume","recipeId":"202","batchId":null,"size":"M","quantity":2}';
  initial_receipt := public.apply_cooked_batch_operation(hid,consume_op,consume_payload);
  IF public.apply_cooked_batch_operation(hid,consume_op,consume_payload) IS DISTINCT FROM initial_receipt||'{"replayed":true}'::jsonb
    OR (SELECT i.data->'medium' FROM public.household_items i WHERE i.household_id=hid AND i.id=old_batch) IS DISTINCT FROM '1'::jsonb
    OR (SELECT i.data->'medium' FROM public.household_items i WHERE i.household_id=hid AND i.id=new_batch) IS DISTINCT FROM '2'::jsonb
    OR (SELECT i.data FROM public.household_items i WHERE i.household_id=hid AND i.id=plan_id) IS DISTINCT FROM saved_plan THEN
    RAISE EXCEPTION 'Cross-workflow: FIFO, reservation protection or consumption replay failed';
  END IF;
  BEGIN
    PERFORM public.apply_cooked_batch_operation(hid,gen_random_uuid(),consume_payload||jsonb_build_object('batchId',old_batch,'quantity',1));
    RAISE EXCEPTION 'Cross-workflow: reserved portion was consumed';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',actors[1]::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actors[1],'role','authenticated','email','fictional-a@example.invalid')::text,true);
  PERFORM public.apply_batch_plan_operation(hid,gen_random_uuid(),jsonb_build_object('domainVersion',2,'action','cancel','date',plan_date,'expected',saved_plan));
  PERFORM public.apply_cooked_batch_operation(hid,gen_random_uuid(),consume_payload||'{"quantity":3}'::jsonb);
  PERFORM public.apply_cooked_batch_operation(hid,gen_random_uuid(),consume_payload||'{"size":"S","quantity":3}'::jsonb);
  IF (SELECT coalesce(sum((i.data->>'medium')::numeric+(i.data->>'small')::numeric),0) FROM public.household_items i WHERE i.household_id=hid AND i.kind='cooked_batch')<>0
    OR (SELECT i.data FROM public.household_items i WHERE i.household_id=hid AND i.id='202' AND i.kind='recipe') IS DISTINCT FROM recipe_before
    OR EXISTS(SELECT 1 FROM public.household_items i WHERE i.household_id=hid AND i.id=plan_id) THEN
    RAISE EXCEPTION 'Cross-workflow: final portion, canceled reservation or recipe preservation failed';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',actors[2]::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actors[2],'role','authenticated','email','fictional-b@example.invalid')::text,true);
  receipt := public.complete_batch_cooking(hid,recook_op,cooking_payload||'{"medium":1,"small":1}'::jsonb);
  IF receipt->'missing' IS DISTINCT FROM '[]'::jsonb
    OR (SELECT coalesce(sum((i.data->>'medium')::numeric),0) FROM public.household_items i WHERE i.household_id=hid AND i.kind='cooked_batch')<>1
    OR (SELECT coalesce(sum((i.data->>'small')::numeric),0) FROM public.household_items i WHERE i.household_id=hid AND i.kind='cooked_batch')<>1
    OR (SELECT coalesce(sum((i.data->>'closed')::numeric+(i.data->>'opened')::numeric),0) FROM public.household_items i WHERE i.household_id=hid AND i.kind='stock_batch')<>3
    OR (SELECT i.data FROM public.household_items i WHERE i.household_id=hid AND i.id='202') IS DISTINCT FROM recipe_before
    OR public.get_household_operation_status(hid,recook_op,jsonb_build_object('action','complete_batch_cooking','payload',cooking_payload||'{"medium":1,"small":1}'::jsonb))->>'status' IS DISTINCT FROM 'committed'
    OR (SELECT count(*) FROM public.inventory_operations o WHERE o.household_id=hid)<>8
    OR NOT EXISTS(SELECT 1 FROM public.household_items i WHERE i.household_id=hid AND i.kind='log') THEN
    RAISE EXCEPTION 'Cross-workflow: recook, conserved quantities, ledger or history failed';
  END IF;
END;
$test$;
-- Force deferred constraints to run before reporting success.
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
SELECT 'PASS: DOMAIN-01 cross-workflow integration; rolled back' AS result;
