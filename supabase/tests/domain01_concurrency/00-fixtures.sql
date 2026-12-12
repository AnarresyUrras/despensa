-- DOMAIN-01 #70: DISPOSABLE TEST DATABASE ONLY. Never run on production.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE SCHEMA domain01_concurrency_test;
REVOKE ALL ON SCHEMA domain01_concurrency_test FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE domain01_concurrency_test.fixtures (household_id uuid PRIMARY KEY, package jsonb NOT NULL);
REVOKE ALL ON domain01_concurrency_test.fixtures FROM PUBLIC, anon, authenticated, service_role;
DO $test$
DECLARE
  actor uuid;
  hid uuid;
  source_rows jsonb := $fixture$[{"id":"rice","kind":"stock","data":{"id":"rice","name":"Rice","unit":"paquetes","closed":3,"opened":1,"min":2,"ean":"123","expiry":"2099-01-03","location":"Shelf","notes":"Original note"}}]$fixture$;
  target_rows jsonb := $fixture$[{"id":"rice","kind":"product","data":{"name":"Rice","ean":"123","id":"rice","unit":"Packungen","min":2}},{"id":"stock-batch:legacy:rice","kind":"stock_batch","data":{"id":"stock-batch:legacy:rice","productId":"rice","closed":3,"opened":1,"location":"Shelf","expiry":"2099-01-03","notes":"Original note"}}]$fixture$;
  mapping_rows jsonb := $fixture$[{"legacyKind":"stock","legacyId":"rice","entityId":"rice","batchId":"stock-batch:legacy:rice","unallocatedMetadata":null}]$fixture$;
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  FOREACH hid IN ARRAY ARRAY['90c01a70-4781-4d98-a535-814230067001'::uuid,'90c01a70-4781-4d98-a535-814230067002'::uuid] LOOP
    INSERT INTO public.households(id,name,join_code,created_by)
      VALUES(hid,'DOMAIN01 concurrency fixture',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
    INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
    INSERT INTO public.household_items(household_id,id,kind,data)
      SELECT hid,r->>'id',r->>'kind',r->'data' FROM jsonb_array_elements(source_rows) t(r);
    INSERT INTO domain01_concurrency_test.fixtures VALUES(hid,jsonb_build_object('householdId',hid,'sourceVersion',1,'targetVersion',2,
      'sourceSnapshot',public._read_domain_migration_source(hid),'targetRows',target_rows,'mappings',mapping_rows));
    PERFORM public._validate_domain_migration_details(hid,(SELECT package FROM domain01_concurrency_test.fixtures WHERE household_id=hid));
  END LOOP;
END;
$test$;
COMMIT;
SELECT 'DOMAIN-01 concurrency fixtures ready' AS result;
