-- #411: complete canonical product metadata editor, exact-source migration.
-- Changes only current product and explicitly linked redundant recipe barcode
-- evidence. No stock amounts, historical purchase or movement records change.
-- Accept both exact deployment orders with #322's membership-session guard.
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
  anchor_0 CONSTANT text := $anchor$  current_stocks jsonb;$anchor$;
  replacement_0 CONSTANT text := $replacement$  current_stocks jsonb;
  current_recipes jsonb := '[]'::jsonb;
  meal jsonb;
  edited_meal jsonb;
  ingredient_key text;
  changed_records jsonb := '[]'::jsonb;$replacement$;
  anchor_1 CONSTANT text := $anchor$p_payload-ARRAY['id','expectedProduct','expectedOffer','product','offer','expectedStocks']<>'{}'::jsonb$anchor$;
  replacement_1 CONSTANT text := $replacement$p_payload-ARRAY['id','expectedProduct','expectedOffer','product','offer','expectedStocks','expectedRecipes']<>'{}'::jsonb
    OR (p_payload ? 'expectedRecipes' AND jsonb_typeof(p_payload->'expectedRecipes') IS DISTINCT FROM 'array')$replacement$;
  anchor_2 CONSTANT text := $anchor$next_offer<>'null'::jsonb OR p_payload ? 'expectedStocks' THEN$anchor$;
  replacement_2 CONSTANT text := $replacement$next_offer<>'null'::jsonb OR p_payload ? 'expectedStocks' OR p_payload ? 'expectedRecipes' THEN$replacement$;
  anchor_3 CONSTANT text := $anchor$      OR (old_product IS NOT NULL AND (
           old_product->'categoryId' IS DISTINCT FROM next_product->'categoryId'
        OR old_product->'usage' IS DISTINCT FROM next_product->'usage'
        OR (old_product->'stockUnit' IS DISTINCT FROM next_product->'stockUnit'
          AND NOT (old_product->'stockUnit'='null'::jsonb AND next_product->>'stockUnit' IS NOT DISTINCT FROM 'packages'))
        OR old_product->'ean' IS DISTINCT FROM next_product->'ean'
      )) THEN$anchor$;
  replacement_3 CONSTANT text := $replacement$      OR (old_product IS NOT NULL AND old_product->'ean' IS DISTINCT FROM next_product->'ean'
        AND next_product->>'ean' !~ '^[0-9]*$')
      OR (next_product ? 'usage' AND (jsonb_typeof(next_product->'usage') IS DISTINCT FROM 'string'
        OR next_product->>'usage' NOT IN ('ingredient','readyMeal','other')))
      OR (next_product->'stockUnit'<>'null'::jsonb AND (jsonb_typeof(next_product->'stockUnit') IS DISTINCT FROM 'string'
        OR next_product->>'stockUnit' NOT IN ('packages','cans','jars','bags','pieces','cartons')))
      OR (next_product->'categoryId'<>'null'::jsonb AND jsonb_typeof(next_product->'categoryId') IS DISTINCT FROM 'string') THEN$replacement$;
  anchor_4 CONSTANT text := $anchor$    -- A household-provided average item mass is optional recipe-price$anchor$;
  replacement_4 CONSTANT text := $replacement$    IF old_product IS NOT NULL AND old_product->>'name' IS DISTINCT FROM next_product->>'name'
      AND EXISTS(SELECT 1 FROM public.household_items WHERE household_id=p_household_id AND kind='product' AND id<>pid
        AND normalize(lower(btrim(regexp_replace(data->>'name','[[:space:]]+',' ','g'))),NFC)=
          normalize(lower(btrim(regexp_replace(next_product->>'name','[[:space:]]+',' ','g'))),NFC)) THEN
      RAISE EXCEPTION 'Product name already exists' USING ERRCODE='PT409';
    END IF;
    IF old_product->'categoryId' IS DISTINCT FROM next_product->'categoryId' AND next_product->>'categoryId' IS NOT NULL THEN
      PERFORM 1 FROM public.household_items WHERE household_id=p_household_id AND kind='category'
        AND id=next_product->>'categoryId' FOR KEY SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Product category unavailable' USING ERRCODE='PT409'; END IF;
    END IF;
    IF next_product->'stockUnit'='null'::jsonb AND EXISTS(
      SELECT 1 FROM public.household_items WHERE household_id=p_household_id AND kind='stock' AND data->>'productId'=pid) THEN
      RAISE EXCEPTION 'Stock unit required for existing stock' USING ERRCODE='22023';
    END IF;
    IF old_product IS NOT NULL AND next_product->'ean' IS DISTINCT FROM old_product->'ean' THEN
      -- Explicitly associated recipes may carry redundant barcode evidence.
      -- Take a complete exact snapshot under the same household lock. Do not
      -- infer links from barcode alone, or touch ingredient names or amounts.
      SELECT coalesce(jsonb_agg(data ORDER BY id COLLATE "C"),'[]'::jsonb) INTO current_recipes
      FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='meal'
        AND EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(i.data->'ingredients','[]'::jsonb) ||
          coalesce(i.data->'recipeIngredients','[]'::jsonb)) entry
          WHERE entry->>'productId'=pid AND nullif(entry->>'productEan','') IS NOT NULL
            AND entry->>'productEan' IS DISTINCT FROM next_product->>'ean');
      IF p_payload->'expectedRecipes' IS DISTINCT FROM current_recipes THEN
        RAISE EXCEPTION 'Recipe barcode links changed; reopen the product' USING ERRCODE='PT409';
      END IF;
    ELSIF p_payload ? 'expectedRecipes' THEN
      RAISE EXCEPTION 'Unexpected recipe snapshot' USING ERRCODE='22023';
    END IF;
    -- A household-provided average item mass is optional recipe-price$replacement$;
  anchor_5 CONSTANT text := $anchor$      OR old_product->'packUnit' IS DISTINCT FROM next_product->'packUnit');$anchor$;
  replacement_5 CONSTANT text := $replacement$      OR old_product->'packUnit' IS DISTINCT FROM next_product->'packUnit'
      OR old_product->'stockUnit' IS DISTINCT FROM next_product->'stockUnit');$replacement$;
  anchor_6 CONSTANT text := $anchor$    IF next_offer<>'null'::jsonb THEN
      INSERT INTO public.normalized_catalog_offers$anchor$;
  replacement_6 CONSTANT text := $replacement$    FOR meal IN SELECT value FROM jsonb_array_elements(current_recipes) LOOP
      edited_meal := meal;
      FOREACH ingredient_key IN ARRAY ARRAY['ingredients','recipeIngredients'] LOOP
        IF jsonb_typeof(edited_meal->ingredient_key)='array' THEN
          edited_meal := jsonb_set(edited_meal,ARRAY[ingredient_key],
            (SELECT coalesce(jsonb_agg(CASE WHEN entry->>'productId'=pid
              AND nullif(entry->>'productEan','') IS NOT NULL AND entry->>'productEan' IS DISTINCT FROM next_product->>'ean'
              THEN CASE WHEN next_product->>'ean'='' THEN entry-'productEan'
                   ELSE jsonb_set(entry,'{productEan}',next_product->'ean') END ELSE entry END ORDER BY ordinal),'[]'::jsonb)
              FROM jsonb_array_elements(edited_meal->ingredient_key) WITH ORDINALITY AS rows(entry,ordinal)));
        END IF;
      END LOOP;
      UPDATE public.household_items SET data=edited_meal,client=NULL
        WHERE household_id=p_household_id AND kind='meal' AND id=meal->>'id';
      changed_records := changed_records || jsonb_build_array(jsonb_build_object('id',meal->>'id','kind','meal'));
    END LOOP;
    IF next_offer<>'null'::jsonb THEN
      INSERT INTO public.normalized_catalog_offers$replacement$;
  anchor_7 CONSTANT text := $anchor$'records',jsonb_build_array(jsonb_build_object('id',pid,'kind','product')));$anchor$;
  replacement_7 CONSTANT text := $replacement$'records',jsonb_build_array(jsonb_build_object('id',pid,'kind','product'))||changed_records);$replacement$;
BEGIN
  SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'),p.proacl,p.proowner,p.prosecdef,p.proconfig
    INTO STRICT source_hash,previous_acl,previous_owner,is_definer,previous_config FROM pg_proc p WHERE p.oid=target;
  IF NOT is_definer OR NOT has_function_privilege('authenticated',target,'EXECUTE')
    OR has_function_privilege('anon',target,'EXECUTE')
    OR has_function_privilege('service_role',target,'EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected catalog offer permissions or security mode';
  END IF;
  CASE source_hash
    WHEN 'e0606ece3feba7ef83d363c69666b69de381b122d19f0f4f99a292460b6049d5' THEN expected_after:='8663f3c7d2a5485ebcb522be4d96089ee1849cd8e765007d9f7d83e8ce889677';
    WHEN 'c42406526f5077ccb2c605ffea08c782d3220d39d5bee3369f213d9a06942600' THEN expected_after:='5153c3b55177a2159015f1e578ae89c0fd5eb7424b6f1dcdb4f449fa73eb9e94';
    ELSE RAISE EXCEPTION 'Unexpected catalog offer source';
  END CASE;
  SELECT pg_get_functiondef(target) INTO definition;
  IF definition IS NULL THEN RAISE EXCEPTION 'Unexpected catalog offer definition'; END IF;
  IF (length(definition)-length(replace(definition,anchor_0,'')))/length(anchor_0)<>1 THEN
    RAISE EXCEPTION 'Unexpected catalog offer anchor 0';
  END IF;
  definition := replace(definition,anchor_0,replacement_0);
  IF (length(definition)-length(replace(definition,anchor_1,'')))/length(anchor_1)<>1 THEN
    RAISE EXCEPTION 'Unexpected catalog offer anchor 1';
  END IF;
  definition := replace(definition,anchor_1,replacement_1);
  IF (length(definition)-length(replace(definition,anchor_2,'')))/length(anchor_2)<>1 THEN
    RAISE EXCEPTION 'Unexpected catalog offer anchor 2';
  END IF;
  definition := replace(definition,anchor_2,replacement_2);
  IF (length(definition)-length(replace(definition,anchor_3,'')))/length(anchor_3)<>1 THEN
    RAISE EXCEPTION 'Unexpected catalog offer anchor 3';
  END IF;
  definition := replace(definition,anchor_3,replacement_3);
  IF (length(definition)-length(replace(definition,anchor_4,'')))/length(anchor_4)<>1 THEN
    RAISE EXCEPTION 'Unexpected catalog offer anchor 4';
  END IF;
  definition := replace(definition,anchor_4,replacement_4);
  IF (length(definition)-length(replace(definition,anchor_5,'')))/length(anchor_5)<>1 THEN
    RAISE EXCEPTION 'Unexpected catalog offer anchor 5';
  END IF;
  definition := replace(definition,anchor_5,replacement_5);
  IF (length(definition)-length(replace(definition,anchor_6,'')))/length(anchor_6)<>1 THEN
    RAISE EXCEPTION 'Unexpected catalog offer anchor 6';
  END IF;
  definition := replace(definition,anchor_6,replacement_6);
  IF (length(definition)-length(replace(definition,anchor_7,'')))/length(anchor_7)<>1 THEN
    RAISE EXCEPTION 'Unexpected catalog offer anchor 7';
  END IF;
  definition := replace(definition,anchor_7,replacement_7);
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
