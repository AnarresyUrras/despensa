-- BUG-143: run only on a disposable migrated database with a fictional Auth user.
-- The structured recipe allowlist is scoped to the normalized write context.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $test$
DECLARE
  actor uuid;
  active_hid uuid := gen_random_uuid();
  staged_hid uuid := gen_random_uuid();
  legacy_hid uuid := gen_random_uuid();
  hid uuid;
  product text := 'product-'||gen_random_uuid();
  missing_product text := 'product-'||gen_random_uuid();
  recipe jsonb := jsonb_build_object('id','fixture-recipe','name','Fabada','portions',0,
    'recipeIngredients',jsonb_build_array(jsonb_build_object(
      'name','Alubias','qty',2000,'unit','g','productId',product,
      'productEan','1234','reuseMapping',true)));
  product_data jsonb := jsonb_build_object('id',product,'name','Alubias','ean','1234',
    'categoryId',NULL,'defaultLocationId',NULL,'stockUnit','cans','packSize',400,'packUnit','g');
BEGIN
  SELECT id INTO STRICT actor FROM auth.users ORDER BY id LIMIT 1;
  FOREACH hid IN ARRAY ARRAY[active_hid,staged_hid,legacy_hid] LOOP
    INSERT INTO public.households(id,name,join_code,created_by)
      VALUES (hid,'Fictional recipe references',
        upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),actor);
    INSERT INTO public.household_members(household_id,user_id,role) VALUES(hid,actor,'owner');
  END LOOP;
  BEGIN
    INSERT INTO public.household_items(household_id,id,kind,data)
      VALUES(legacy_hid,'fixture-recipe','meal',recipe);
    RAISE EXCEPTION 'Legacy recipe accepted normalized product references';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  UPDATE public.household_storage_contracts SET writes_paused=true WHERE household_id=staged_hid;
  INSERT INTO public.household_storage_migration_transactions VALUES(staged_hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data)
    VALUES(staged_hid,'fixture-recipe','meal',recipe);
  INSERT INTO public.household_items(household_id,id,kind,data)
    VALUES(staged_hid,product,'product',product_data);
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_migration_transactions WHERE household_id=staged_hid;

  SET CONSTRAINTS ALL DEFERRED;
  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=active_hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(active_hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data)
    VALUES(active_hid,'fixture-recipe','meal',recipe);
  INSERT INTO public.household_items(household_id,id,kind,data)
    VALUES(active_hid,product,'product',product_data);
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=active_hid;
  SET CONSTRAINTS ALL IMMEDIATE;

  BEGIN
    SET CONSTRAINTS ALL DEFERRED;
    INSERT INTO public.household_storage_v2_transactions VALUES(active_hid,pg_current_xact_id());
    UPDATE public.household_items SET data=jsonb_set(data,'{recipeIngredients,0,productId}',to_jsonb(missing_product))
      WHERE household_id=active_hid AND id='fixture-recipe';
    DELETE FROM public.household_storage_v2_transactions WHERE household_id=active_hid;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'Normalized recipe accepted a nonexistent product';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  IF (SELECT data#>>'{recipeIngredients,0,productId}' FROM public.household_items
      WHERE household_id=active_hid AND id='fixture-recipe') IS DISTINCT FROM product THEN
    RAISE EXCEPTION 'A failed reference update changed the recipe';
  END IF;
END;
$test$;

ROLLBACK;
SELECT 'PASS: normalized recipe binding, staging order and legacy validation' AS result;
