-- DOMAIN-01 (#70): only in a disposable test database as administrator.
-- Requires the previous DOMAIN-01 migrations and a fictional Auth user.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;
DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  pkg jsonb;
  bad jsonb;
  api_role text;
  variant integer;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_function_privilege(api_role,'public._validate_domain_migration_package(uuid,jsonb)','EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected validator privilege';
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS 01: private validator';
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by) VALUES
    (hid,'DOMAIN01 fictional validation',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES (hid,actor,'owner');
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,'rice','stock','{"id":"rice","name":"Rice","unit":"Packungen","closed":3,"opened":1,"min":0}'),
    (hid,'soup','meal','{"id":"soup","name":"Soup","portions":5,"small":2,"photoPath":"fictional/photo.png","pdfPath":"fictional/recipe.pdf"}'),
    (hid,'empty','meal','{"id":"empty","name":"Empty recipe","portions":0}'),
    (hid,'cat-a','cat','{"id":"cat-a","name":"Shelf"}');
  pkg := jsonb_build_object('householdId',hid,'sourceVersion',1,'targetVersion',2,
    'sourceSnapshot',public._read_domain_migration_source(hid),
    'targetRows','[
      {"id":"rice","kind":"product","data":{"id":"rice","name":"Rice","unit":"Packungen","min":0}},
      {"id":"stock-batch:legacy:rice","kind":"stock_batch","data":{"id":"stock-batch:legacy:rice","productId":"rice","closed":3,"opened":1,"expiry":null,"location":null,"notes":""}},
      {"id":"soup","kind":"recipe","data":{"id":"soup","name":"Soup","photoPath":"fictional/photo.png","pdfPath":"fictional/recipe.pdf"}},
      {"id":"cooked-batch:legacy:soup","kind":"cooked_batch","data":{"id":"cooked-batch:legacy:soup","recipeId":"soup","medium":3,"small":2,"preparedOn":null,"frozenOn":null,"location":null,"box":""}},
      {"id":"empty","kind":"recipe","data":{"id":"empty","name":"Empty recipe"}},
      {"id":"cat-a","kind":"cat","data":{"id":"cat-a","name":"Shelf"}}
    ]'::jsonb,
    'mappings','[
      {"legacyKind":"stock","legacyId":"rice","entityId":"rice","batchId":"stock-batch:legacy:rice","unallocatedMetadata":null},
      {"legacyKind":"meal","legacyId":"soup","entityId":"soup","batchId":"cooked-batch:legacy:soup","unallocatedMetadata":null},
      {"legacyKind":"meal","legacyId":"empty","entityId":"empty","batchId":null,"unallocatedMetadata":{"preparedOn":null,"frozenOn":null,"location":null,"box":""}}
    ]'::jsonb);
  PERFORM public._validate_domain_migration_package(hid,pkg);
  RAISE NOTICE 'PASS 02: valid package with empty recipe';

  FOR variant IN 1..7 LOOP
    bad := CASE variant
      WHEN 1 THEN jsonb_set(pkg,'{householdId}',to_jsonb(gen_random_uuid()))
      WHEN 2 THEN jsonb_set(pkg,'{targetRows,1,data,closed}','4')
      WHEN 3 THEN jsonb_set(pkg,'{targetRows,3,data,small}','1')
      WHEN 4 THEN jsonb_set(pkg,'{targetRows,2,data,pdfPath}','"wrong.pdf"')
      WHEN 5 THEN pkg #- '{targetRows,4}'
      WHEN 6 THEN jsonb_set(pkg,'{mappings,0,batchId}','null')
      WHEN 7 THEN jsonb_set(pkg,'{targetRows,5,data,name}','"Changed shelf"')
    END;
    BEGIN
      PERFORM public._validate_domain_migration_package(hid,bad);
      RAISE EXCEPTION 'Tampered package accepted: %',variant;
    EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
    END;
    RAISE NOTICE 'PASS %: tampered package rejected',variant + 2;
  END LOOP;
  UPDATE public.household_items SET data=jsonb_set(data,'{closed}','4') WHERE household_id=hid AND id='rice';
  BEGIN
    PERFORM public._validate_domain_migration_package(hid,pkg);
    RAISE EXCEPTION 'Stale package accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  RAISE NOTICE 'PASS 10: stale snapshot rejected';
  IF EXISTS (SELECT 1 FROM public.household_domain_migrations WHERE household_id=hid)
    OR (SELECT domain_version FROM public.household_domain_versions WHERE household_id=hid) IS DISTINCT FROM 1
    OR (SELECT count(*) FROM public.household_items WHERE household_id=hid) <> 4 THEN
    RAISE EXCEPTION 'Read-only validator modified household';
  END IF;
  RAISE NOTICE 'PASS 11: no cutover or ledger receipt';
END;
$test$;
ROLLBACK;
