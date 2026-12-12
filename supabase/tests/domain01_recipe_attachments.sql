-- Disposable TEST database only. No actual storage bytes are created or deleted.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
DO $test$
DECLARE
  actor uuid;
  hid uuid := gen_random_uuid();
  recipe_op uuid := gen_random_uuid();
  recipe_id text := 'recipe:'||recipe_op::text;
  photo_path text := hid::text||'/recipes/'||gen_random_uuid()::text||'.png';
  pdf_path text := hid::text||'/recipes/'||gen_random_uuid()::text||'.pdf';
  create_payload jsonb := '{"domainVersion":2,"kind":"recipe","id":null,"expected":null,"changes":{"name":"Fictional soup","category":"","recipeText":"Cook","recipeUrl":"","ingredients":[]}}';
  original_recipe jsonb;
  edit_payload jsonb;
  bad_op uuid := gen_random_uuid();
  edit_op uuid := gen_random_uuid();
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  INSERT INTO public.households(id,name,join_code,created_by) VALUES(hid,'DOMAIN-01 fictional files',upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
  INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  UPDATE public.household_domain_versions SET domain_version=2 WHERE household_id=hid;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','email','fictional@example.invalid')::text,true);
  -- Group 1: foreign, malformed and nonexistent paths cannot become references.
  BEGIN PERFORM public.save_domain_master_data(hid,bad_op,jsonb_set(create_payload,'{changes,photoPath}',to_jsonb('foreign/recipes/x.png'::text))); RAISE EXCEPTION 'Foreign path accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN PERFORM public.save_domain_master_data(hid,bad_op,jsonb_set(create_payload,'{changes,photoPath}',to_jsonb(pdf_path))); RAISE EXCEPTION 'Wrong extension accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN PERFORM public.save_domain_master_data(hid,bad_op,jsonb_set(create_payload,'{changes,photoPath}',to_jsonb(photo_path))); RAISE EXCEPTION 'Missing object accepted'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  IF EXISTS (SELECT 1 FROM public.inventory_operations o WHERE o.household_id=hid AND o.operation_id=bad_op) THEN RAISE EXCEPTION 'Rejected write persisted'; END IF;
  -- Group 2: simulate metadata of an uploaded object, inside a rolled-back test.
  -- Never use direct storage metadata writes for actual uploads.
  IF NOT EXISTS (SELECT 1 FROM storage.buckets b WHERE b.id='household-files') THEN RAISE EXCEPTION 'Test bucket household-files required'; END IF;
  INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
    ('household-files',photo_path,'{"mimetype":"image/png","size":100}'::jsonb),
    ('household-files',pdf_path,'{"mimetype":"application/pdf","size":200}'::jsonb);
  PERFORM public.save_domain_master_data(hid,recipe_op,jsonb_set(create_payload,'{changes,photoPath}',to_jsonb(photo_path)));
  SELECT i.data INTO STRICT original_recipe FROM public.household_items i WHERE i.household_id=hid AND i.id=recipe_id;
  IF original_recipe->>'photoPath' IS DISTINCT FROM photo_path OR original_recipe->>'pdfPath' IS DISTINCT FROM '' THEN RAISE EXCEPTION 'Recipe photo creation failed'; END IF;
  -- Group 3: replacement/removal is an atomic reference change; old file remains.
  edit_payload := jsonb_build_object('domainVersion',2,'kind','recipe','id',recipe_id,'expected',original_recipe,'changes',jsonb_build_object('photoPath','','pdfPath',pdf_path));
  PERFORM public.save_domain_master_data(hid,edit_op,edit_payload);
  IF (SELECT i.data FROM public.household_items i WHERE i.household_id=hid AND i.id=recipe_id) IS DISTINCT FROM (original_recipe||jsonb_build_object('photoPath','','pdfPath',pdf_path))
    OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='household-files' AND o.name=photo_path) THEN RAISE EXCEPTION 'Attachment edit lost data'; END IF;
  IF public.save_domain_master_data(hid,edit_op,edit_payload)->'replayed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Attachment replay failed'; END IF;
  BEGIN PERFORM public.save_domain_master_data(hid,bad_op,edit_payload); RAISE EXCEPTION 'Stale recipe edit accepted'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  -- Group 4: a wrong MIME type or oversized object is rejected.
  SELECT i.data INTO STRICT original_recipe FROM public.household_items i WHERE i.household_id=hid AND i.id=recipe_id;
  edit_payload := jsonb_build_object('domainVersion',2,'kind','recipe','id',recipe_id,'expected',original_recipe,'changes',jsonb_build_object('photoPath',photo_path));
  UPDATE storage.objects o SET metadata='{"mimetype":"application/pdf","size":100}'::jsonb WHERE o.bucket_id='household-files' AND o.name=photo_path;
  BEGIN PERFORM public.save_domain_master_data(hid,bad_op,edit_payload); RAISE EXCEPTION 'Wrong MIME accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  UPDATE storage.objects o SET metadata='{"mimetype":"image/png","size":5242881}'::jsonb WHERE o.bucket_id='household-files' AND o.name=photo_path;
  BEGIN PERFORM public.save_domain_master_data(hid,bad_op,edit_payload); RAISE EXCEPTION 'Oversized object accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  IF (SELECT i.data FROM public.household_items i WHERE i.household_id=hid AND i.id=recipe_id) IS DISTINCT FROM original_recipe
    OR EXISTS (SELECT 1 FROM public.inventory_operations o WHERE o.household_id=hid AND o.operation_id=bad_op) THEN RAISE EXCEPTION 'Rejected attachment persisted'; END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: DOMAIN-01 recipe attachment test groups completed; rolled back' AS result;
