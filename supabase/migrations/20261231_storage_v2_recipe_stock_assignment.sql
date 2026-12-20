-- Save only the explicit reference chosen in the missing-ingredient dialog.
-- Requires an already active v2 contract; never changes the contract itself.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.assign_normalized_recipe_stock(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'assign_normalized_recipe_stock';
  meal_id text := p_payload->>'mealId';
  stock_id text := p_payload->>'stockId';
  ingredient_index integer;
  path text[];
  meal jsonb;
  stock jsonb;
  product jsonb;
  ingredients jsonb;
  ingredient jsonb;
  reference jsonb;
  request_data jsonb;
  prior public.inventory_operations%ROWTYPE;
  receipt jsonb;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL OR p_operation_id IS NULL THEN
    RAISE EXCEPTION 'Authentication and operation ID required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members
    WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR p_payload - ARRAY['mealId','stockId','index','expectedIngredients'] <> '{}'::jsonb
    OR jsonb_typeof(p_payload->'mealId') IS DISTINCT FROM 'string' OR nullif(btrim(meal_id),'') IS NULL
    OR jsonb_typeof(p_payload->'stockId') IS DISTINCT FROM 'string' OR nullif(btrim(stock_id),'') IS NULL
    OR jsonb_typeof(p_payload->'index') IS DISTINCT FROM 'number'
    OR coalesce(p_payload->>'index','') !~ '^(0|[1-9][0-9]{0,8})$'
    OR jsonb_typeof(p_payload->'expectedIngredients') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid ingredient assignment' USING ERRCODE='22023';
  END IF;
  ingredient_index := (p_payload->>'index')::integer;
  request_data := jsonb_build_object('action',action_name,'payload',p_payload);
  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result || '{"replayed":true}'::jsonb;
  END IF;

  SELECT data INTO meal FROM public.household_items
    WHERE household_id=p_household_id AND id=meal_id AND kind='meal' FOR UPDATE;
  IF NOT FOUND OR meal->>'freezerItemType'='ingredient' THEN
    RAISE EXCEPTION 'Recipe not available' USING ERRCODE='P0002';
  END IF;
  ingredients := meal->'recipeIngredients';
  IF ingredients IS DISTINCT FROM p_payload->'expectedIngredients' THEN
    RAISE EXCEPTION 'Recipe ingredients changed; reopen the assignment' USING ERRCODE='PT409';
  END IF;
  ingredient := ingredients->ingredient_index;
  IF jsonb_typeof(ingredient) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Ingredient not found at this index' USING ERRCODE='22023';
  END IF;

  SELECT data INTO stock FROM public.household_items
    WHERE household_id=p_household_id AND id=stock_id AND kind='stock' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Selected stock is no longer available' USING ERRCODE='P0002'; END IF;
  SELECT data INTO product FROM public.household_items
    WHERE household_id=p_household_id AND id=stock->>'productId' AND kind='product' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Selected product is no longer available' USING ERRCODE='P0002'; END IF;
  reference := jsonb_build_object('stockId',stock_id,'productId',product->>'id')
    || CASE WHEN length(product->>'ean') BETWEEN 1 AND 200 AND product->>'ean' ~ '[^[:space:]]'
      THEN jsonb_build_object('productEan',product->>'ean') ELSE '{}'::jsonb END;
  -- The product identity survives a later stock relocation; freezer placement
  -- is inventory metadata and must not be copied into the recipe.
  IF ingredient->>'stockId'=stock_id AND ingredient->>'productId'=product->>'id' THEN
    path := NULL;
  ELSE
    path := ARRAY['recipeIngredients', ingredient_index::text];
    ingredient := (ingredient - ARRAY['stockId','productId','productEan','catalogProductId','reuseMapping']) || reference;
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  IF path IS NOT NULL THEN
    UPDATE public.household_items SET data=jsonb_set(data,path,ingredient),client=NULL
      WHERE household_id=p_household_id AND id=meal_id AND kind='meal';
  END IF;
  receipt := jsonb_build_object('action',action_name,'replayed',false,'mealId',meal_id,
    'stockId',stock_id,'productId',product->>'id','index',ingredient_index,
    'records',jsonb_build_array(jsonb_build_object('id',meal_id,'kind','meal')));
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_normalized_recipe_stock(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.assign_normalized_recipe_stock(uuid,uuid,jsonb) TO authenticated;
COMMIT;
