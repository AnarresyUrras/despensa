-- DOMAIN-01 #70. DISPOSABLE TEST DATABASE ONLY. Never run on production.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $test$
DECLARE
  hid constant uuid := '90c01a70-4781-4d98-a535-814230067003';
  actors uuid[];
  fixture jsonb := $fixture${"sourceRows":[{"id":"101","kind":"stock","data":{"id":101,"name":"Rice","unit":"Packungen","closed":3,"opened":1,"min":2,"expiry":"2099-01-03","location":"Shelf A","notes":"Original"}},{"id":"202","kind":"meal","data":{"id":202,"name":"Soup","portions":3,"small":1,"date":"2020-01-01","location":"Freezer A","box":"Box A","photoPath":"fictional/photo.png","pdfPath":"fictional/recipe.pdf","ingredients":[{"stockId":101,"name":"Rice","qty":2}],"recipeText":"Cook slowly"}}],"targetRows":[{"id":"101","kind":"product","data":{"name":"Rice","id":"101","unit":"Packungen","min":2}},{"id":"202","kind":"recipe","data":{"name":"Soup","photoPath":"fictional/photo.png","pdfPath":"fictional/recipe.pdf","ingredients":[{"name":"Rice","qty":2,"productId":"101"}],"recipeText":"Cook slowly","id":"202"}},{"id":"cooked-batch:legacy:202","kind":"cooked_batch","data":{"id":"cooked-batch:legacy:202","recipeId":"202","medium":2,"small":1,"preparedOn":"2020-01-01","frozenOn":null,"location":"Freezer A","box":"Box A"}},{"id":"stock-batch:legacy:101","kind":"stock_batch","data":{"id":"stock-batch:legacy:101","productId":"101","closed":3,"opened":1,"location":"Shelf A","expiry":"2099-01-03","notes":"Original"}}],"mappings":[{"legacyKind":"stock","legacyId":"101","entityId":"101","batchId":"stock-batch:legacy:101","unallocatedMetadata":null},{"legacyKind":"meal","legacyId":"202","entityId":"202","batchId":"cooked-batch:legacy:202","unallocatedMetadata":null}]}$fixture$;
  pkg jsonb;
  receipt jsonb;
BEGIN
  IF to_regprocedure('public.apply_batch_plan_operation(uuid,uuid,jsonb)') IS NULL OR to_regprocedure('public.save_domain_master_data(uuid,uuid,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'Install the complete v2 test migrations first';
  END IF;
  SELECT array_agg(u.id ORDER BY u.id) INTO actors FROM (SELECT id FROM auth.users ORDER BY id LIMIT 2) u;
  IF coalesce(cardinality(actors),0) <> 2 THEN RAISE EXCEPTION 'Two fictional Auth users required'; END IF;
  IF EXISTS(SELECT 1 FROM public.households WHERE id=hid) THEN RAISE EXCEPTION 'Fixture already exists; inspect before retrying'; END IF;
  INSERT INTO public.households(id,name,join_code,created_by) VALUES(hid,'DOMAIN01 v2 concurrency fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actors[1]);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actors[1],'owner'),(hid,actors[2],'member');
  INSERT INTO public.household_items(household_id,id,kind,data)
    SELECT hid,r.value->>'id',r.value->>'kind',r.value->'data' FROM jsonb_array_elements(fixture->'sourceRows') r(value);
  pkg := jsonb_build_object('householdId',hid,'sourceVersion',1,'targetVersion',2,'sourceSnapshot',public._read_domain_migration_source(hid),'targetRows',fixture->'targetRows','mappings',fixture->'mappings');
  receipt := public._apply_domain_migration(hid,pkg);
  IF receipt->'domainVersion' IS DISTINCT FROM '2'::jsonb OR receipt->'replayed' IS DISTINCT FROM 'false'::jsonb THEN RAISE EXCEPTION 'Fixture cutover failed'; END IF;
END;
$test$;
SET CONSTRAINTS ALL IMMEDIATE;
COMMIT;
SELECT 'PASS: v2 concurrency fixture ready' AS result;
