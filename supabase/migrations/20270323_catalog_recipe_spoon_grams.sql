-- Optional product-specific spoon weights for recipe cost; no stock or history writes.
-- Accept only the reviewed #415 source or the exact dormant #322 strict-scope
-- equivalent; both migration orders converge without relaxing access checks.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $migration$
DECLARE
  target constant regprocedure := 'public.mutate_normalized_catalog_offer(uuid,uuid,jsonb)'::regprocedure;
  definition text;
  source_hash text;
  expected_after text;
  previous_acl aclitem[];
  current_acl aclitem[];
  previous_owner oid;
  current_owner oid;
  previous_config text[];
  current_config text[];
  is_definer boolean;
  allowed_keys CONSTANT text := $anchor$next_product-ARRAY['id','name','ean','categoryId','defaultLocationId','stockUnit','packSize','packUnit','usage','averageItemGrams','preparedYield']<>'{}'::jsonb$anchor$;
  location_check CONSTANT text := $anchor$    IF next_product->>'defaultLocationId' IS NOT NULL THEN$anchor$;
  validation CONSTANT text := $replacement$    -- Product-specific measured grams per spoon for recipe costing only.
    -- Omission preserves metadata; explicit null or an empty object clears.
    IF NOT next_product ? 'recipeSpoonGrams' AND old_product ? 'recipeSpoonGrams' THEN
      next_product := next_product || jsonb_build_object('recipeSpoonGrams',old_product->'recipeSpoonGrams');
    END IF;
    IF next_product ? 'recipeSpoonGrams' AND next_product->'recipeSpoonGrams'<>'null'::jsonb THEN
      IF jsonb_typeof(next_product->'recipeSpoonGrams') IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Invalid recipe spoon grams' USING ERRCODE='22023';
      END IF;
      IF EXISTS(SELECT 1 FROM jsonb_each(next_product->'recipeSpoonGrams') spoon(k,v)
        WHERE k NOT IN ('el','elHeaped','tl','tlHeaped')
          OR CASE WHEN jsonb_typeof(v)='number' THEN public._inventory_number(v,max_safe,false)=0 ELSE true END) THEN
        RAISE EXCEPTION 'Invalid recipe spoon grams' USING ERRCODE='22023';
      END IF;
    END IF;
$replacement$;
BEGIN
  SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'),p.proacl,p.proowner,p.prosecdef,p.proconfig
    INTO STRICT source_hash,previous_acl,previous_owner,is_definer,previous_config FROM pg_proc p WHERE p.oid=target;
  IF NOT is_definer
    OR previous_owner IS DISTINCT FROM (SELECT oid FROM pg_roles WHERE rolname=current_user)
    OR previous_config IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']::text[]
    OR NOT has_function_privilege('authenticated',target,'EXECUTE')
    OR has_function_privilege('anon',target,'EXECUTE')
    OR has_function_privilege('service_role',target,'EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected catalog offer permissions or security mode';
  END IF;
  CASE source_hash
    WHEN '8663f3c7d2a5485ebcb522be4d96089ee1849cd8e765007d9f7d83e8ce889677' THEN
      expected_after:='3ec933f42e659ac5ff8ba55f22f08551ffe6741af803330624a9c0c65258d8be';
    WHEN '8d9737a96451580f6b0f7bbc1bf944fff2e101ce5bf9529376e51b00dc40452c' THEN
      expected_after:='d2503fc3f4729c12f6fdf7820ba66c35c55ce15654c6dc188312083876d68a3d';
    ELSE RAISE EXCEPTION 'Unexpected catalog offer source';
  END CASE;
  SELECT pg_get_functiondef(target) INTO definition;
  IF definition IS NULL
    OR (length(definition)-length(replace(definition,allowed_keys,'')))/length(allowed_keys)<>1
    OR (length(definition)-length(replace(definition,location_check,'')))/length(location_check)<>1 THEN
    RAISE EXCEPTION 'Unexpected catalog offer definition';
  END IF;
  definition := replace(definition,allowed_keys,$replacement$next_product-ARRAY['id','name','ean','categoryId','defaultLocationId','stockUnit','packSize','packUnit','usage','averageItemGrams','preparedYield','recipeSpoonGrams']<>'{}'::jsonb$replacement$);
  definition := replace(definition,location_check,validation||location_check);
  EXECUTE definition;
  SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'),p.proacl,p.proowner,p.prosecdef,p.proconfig
    INTO STRICT source_hash,current_acl,current_owner,is_definer,current_config FROM pg_proc p WHERE p.oid=target;
  IF NOT is_definer OR source_hash IS DISTINCT FROM expected_after
    OR current_acl IS DISTINCT FROM previous_acl OR current_owner IS DISTINCT FROM previous_owner
    OR current_config IS DISTINCT FROM previous_config THEN
    RAISE EXCEPTION 'Catalog offer transformation changed unexpected source or permissions';
  END IF;
END
$migration$;
COMMIT;
