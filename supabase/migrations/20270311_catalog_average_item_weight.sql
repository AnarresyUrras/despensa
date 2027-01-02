-- #373: optional average grams per individual item for recipe price estimates.
-- Patch only exact existing reviewed catalog bodies; preserve all guards,
-- ownership, ACL, security metadata, stock, price and purchase history.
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
  allowed_keys CONSTANT text := $anchor$next_product-ARRAY['id','name','ean','categoryId','defaultLocationId','stockUnit','packSize','packUnit','usage']<>'{}'::jsonb$anchor$;
  location_check CONSTANT text := $anchor$    IF next_product->>'defaultLocationId' IS NOT NULL THEN$anchor$;
  validation CONSTANT text := $replacement$    -- A household-provided average item mass is optional recipe-price
    -- metadata. Neither package contents nor stock amounts are modified.
    IF NOT next_product ? 'averageItemGrams' AND old_product ? 'averageItemGrams' THEN
      next_product := next_product || jsonb_build_object('averageItemGrams',old_product->'averageItemGrams');
    END IF;
    IF next_product ? 'averageItemGrams' AND next_product->'averageItemGrams'<>'null'::jsonb THEN
      IF jsonb_typeof(next_product->'averageItemGrams') IS DISTINCT FROM 'number'
        OR public._inventory_number(next_product->'averageItemGrams',max_safe,false)=0 THEN
        RAISE EXCEPTION 'Invalid average item weight' USING ERRCODE='22023';
      END IF;
    END IF;
$replacement$;
BEGIN
  SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'),p.proacl,p.proowner,p.prosecdef,p.proconfig
    INTO STRICT source_hash,previous_acl,previous_owner,is_definer,previous_config FROM pg_proc p WHERE p.oid=target;
  IF NOT is_definer OR NOT has_function_privilege('authenticated',target,'EXECUTE')
    OR has_function_privilege('anon',target,'EXECUTE')
    OR has_function_privilege('service_role',target,'EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected catalog offer permissions or security mode';
  END IF;
  CASE source_hash
    WHEN '44136b89ea386f6e345025f4bedf438c62b755ca724f4497ed0660ca0ed32b8d' THEN
      expected_after:='411f698b98ab24682b16336ab574f52e65078506cfc1631c62788826f0c0cc1a';
    WHEN '293e685eb1bc50e84c3f6d8886eefcf2058e5c3186579fd6f4c298cadac738a2' THEN
      expected_after:='04c9b33ec6ef0e85466c711933dcfa2ffd3174ef3c10afb4af9d2e9a1ecd8897';
    ELSE RAISE EXCEPTION 'Unexpected catalog offer source';
  END CASE;
  SELECT pg_get_functiondef(target) INTO definition;
  IF definition IS NULL
    OR (length(definition)-length(replace(definition,allowed_keys,'')))/length(allowed_keys)<>1
    OR (length(definition)-length(replace(definition,location_check,'')))/length(location_check)<>1 THEN
    RAISE EXCEPTION 'Unexpected catalog offer definition';
  END IF;
  definition := replace(definition,allowed_keys,$replacement$next_product-ARRAY['id','name','ean','categoryId','defaultLocationId','stockUnit','packSize','packUnit','usage','averageItemGrams']<>'{}'::jsonb$replacement$);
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
