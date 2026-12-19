-- BUG-143: explicitly learn packaging during a reviewed v2 recipe purchase.
-- Existing package metadata and opened-package remainder are never overwritten.
BEGIN;
CREATE OR REPLACE FUNCTION public.confirm_normalized_recipe_purchase(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'confirm_normalized_recipe_purchase';
  max_safe constant numeric := 9007199254740991;
  expected jsonb := p_payload->'shopping';
  target jsonb := p_payload->'target';
  shopping_id text := expected->>'id';
  create_product boolean := coalesce(target->'newProduct'='true'::jsonb,false);
  use_existing_product boolean := coalesce(target->'existingProduct'='true'::jsonb,false);
  package_details jsonb := p_payload->'packageDetails';
  learn_packaging boolean := coalesce(p_payload ? 'packageDetails',false);
  pack_size jsonb;
  pack_unit text;
  requested_name text := btrim(target->>'name');
  stock_id text := target->>'stockId';
  resolved_stock_id text;
  product_id text;
  location_id text;
  packages numeric;
  remaining numeric;
  request_data jsonb;
  prior public.inventory_operations%ROWTYPE;
  shopping jsonb;
  stock jsonb;
  product jsonb;
  location jsonb;
  stock_unit text;
  log_record jsonb;
  records jsonb;
  receipt jsonb;
BEGIN
  IF actor IS NULL OR p_operation_id IS NULL THEN
    RAISE EXCEPTION 'Authentication and operation ID required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE = 'PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR p_payload-ARRAY['shopping','target','packages','packageDetails']<>'{}'::jsonb
    OR jsonb_typeof(expected) IS DISTINCT FROM 'object'
    OR jsonb_typeof(expected->'id') IS DISTINCT FROM 'string'
    OR NOT starts_with(shopping_id,'physical-manual:')
    OR jsonb_typeof(target) IS DISTINCT FROM 'object'
    OR (NOT create_product AND NOT use_existing_product AND (jsonb_typeof(target->'stockId') IS DISTINCT FROM 'string'
      OR nullif(btrim(stock_id),'') IS NULL)) THEN
    RAISE EXCEPTION 'Invalid reviewed recipe purchase' USING ERRCODE = '22023';
  END IF;
  packages := public._inventory_number(p_payload->'packages',max_safe,true);
  IF packages=0 THEN RAISE EXCEPTION 'Invalid number of acquired packages' USING ERRCODE = '22023'; END IF;
  request_data := jsonb_build_object('action',action_name,'payload',p_payload);
  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE = '22023';
    END IF;
    RETURN prior.result || '{"replayed":true}'::jsonb;
  END IF;

  SELECT data INTO shopping FROM public.household_items
    WHERE household_id=p_household_id AND id=shopping_id AND kind='shopping' FOR UPDATE;
  IF NOT FOUND OR shopping IS DISTINCT FROM expected OR shopping->'done' IS DISTINCT FROM 'false'::jsonb
    OR coalesce(shopping->'auto','false'::jsonb)<>'false'::jsonb
    OR shopping->>'stockId' IS NOT NULL OR shopping->>'productId' IS NOT NULL
    OR coalesce(shopping->>'unit','') NOT IN ('g','ml','Stk') THEN
    RAISE EXCEPTION 'Shopping row changed; refresh the list' USING ERRCODE = 'PT409';
  END IF;
  IF create_product THEN
    IF target - ARRAY['newProduct','name','locationId','stockUnit','packSize','packUnit'] <> '{}'::jsonb
      OR jsonb_typeof(target->'name') IS DISTINCT FROM 'string'
      OR nullif(requested_name,'') IS NULL OR length(requested_name)>300
      OR jsonb_typeof(target->'locationId') IS DISTINCT FROM 'string'
      OR coalesce(target->>'stockUnit','') NOT IN ('packages','cans','jars','bags','pieces','cartons')
      OR coalesce(target->>'packUnit','') NOT IN ('g','ml','pieces')
      OR public._inventory_number(target->'packSize',max_safe,false)<=0 THEN
      RAISE EXCEPTION 'Invalid new recipe purchase product' USING ERRCODE = '22023';
    END IF;
    location_id := target->>'locationId';
    SELECT data INTO location FROM public.household_items
      WHERE household_id=p_household_id AND id=location_id AND kind='location' FOR KEY SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Selected location changed' USING ERRCODE = 'PT409'; END IF;
    IF EXISTS (SELECT 1 FROM public.household_items p
      WHERE p.household_id=p_household_id AND p.kind='product'
        AND normalize(lower(btrim(regexp_replace(p.data->>'name','[[:space:]]+',' ','g'))),NFC)
          = normalize(lower(btrim(regexp_replace(requested_name,'[[:space:]]+',' ','g'))),NFC)
    ) THEN
      RAISE EXCEPTION 'Product name already exists; choose existing stock' USING ERRCODE = 'PT409';
    END IF;
    product_id := 'product-'||p_operation_id;
    product := jsonb_build_object('id',product_id,'name',requested_name,'ean','',
      'categoryId',NULL,'defaultLocationId',location_id,
      'stockUnit',target->>'stockUnit','packSize',target->'packSize','packUnit',target->'packUnit');
  ELSIF use_existing_product THEN
    product_id := target->>'productId';
    location_id := target->>'locationId';
    SELECT data INTO product FROM public.household_items
      WHERE household_id=p_household_id AND id=product_id AND kind='product' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Selected product changed' USING ERRCODE = 'PT409'; END IF;
    SELECT data INTO location FROM public.household_items
      WHERE household_id=p_household_id AND id=location_id AND kind='location' FOR KEY SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Selected location changed' USING ERRCODE = 'PT409'; END IF;
    IF target IS DISTINCT FROM jsonb_build_object(
      'existingProduct',true,'productId',product_id,'locationId',location_id,
      'stockUnit',product->>'stockUnit','packSize',product->'packSize','packUnit',product->'packUnit') THEN
      RAISE EXCEPTION 'Reviewed packaging changed' USING ERRCODE = 'PT409';
    END IF;
    -- The selected location may have acquired a placement since review.
    -- If so, preserve that row rather than creating duplicate stock.
    SELECT i.id,i.data INTO stock_id,stock FROM public.household_items i
      WHERE i.household_id=p_household_id AND i.kind='stock'
        AND i.data->>'productId'=product_id AND i.data->>'locationId'=location_id FOR UPDATE;
    IF FOUND AND public._inventory_number(stock->'closed',max_safe,true)
      + public._inventory_number(stock->'opened',max_safe,true) + packages > max_safe THEN
      RAISE EXCEPTION 'Stock count exceeds safe range' USING ERRCODE = '22023';
    END IF;
  ELSE
    SELECT data INTO stock FROM public.household_items
      WHERE household_id=p_household_id AND id=stock_id AND kind='stock' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Selected stock changed' USING ERRCODE = 'PT409'; END IF;
    product_id := stock->>'productId';
    location_id := stock->>'locationId';
    SELECT data INTO STRICT product FROM public.household_items
      WHERE household_id=p_household_id AND id=product_id AND kind='product' FOR UPDATE;
    SELECT data INTO STRICT location FROM public.household_items
      WHERE household_id=p_household_id AND id=location_id AND kind='location' FOR KEY SHARE;
    IF target IS DISTINCT FROM jsonb_build_object(
      'stockId',stock_id,'productId',product_id,'locationId',location_id,
      'stockUnit',product->>'stockUnit','packSize',product->'packSize','packUnit',product->'packUnit') THEN
      RAISE EXCEPTION 'Reviewed packaging or stock placement changed' USING ERRCODE = 'PT409';
    END IF;
    IF public._inventory_number(stock->'closed',max_safe,true)
      + public._inventory_number(stock->'opened',max_safe,true) + packages > max_safe THEN
      RAISE EXCEPTION 'Stock count exceeds safe range' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF learn_packaging THEN
    IF create_product OR product->'packSize' IS DISTINCT FROM 'null'::jsonb
      OR product->'packUnit' IS DISTINCT FROM 'null'::jsonb THEN
      RAISE EXCEPTION 'Package details already exist; refresh the product' USING ERRCODE = 'PT409';
    END IF;
    IF jsonb_typeof(package_details) IS DISTINCT FROM 'object'
      OR package_details-ARRAY['packSize','packUnit']<>'{}'::jsonb
      OR coalesce(package_details->>'packUnit','') NOT IN ('g','ml','pieces')
      OR public._inventory_number(package_details->'packSize',max_safe,false)<=0 THEN
      RAISE EXCEPTION 'Invalid explicit package details' USING ERRCODE = '22023';
    END IF;
    pack_size := package_details->'packSize';
    pack_unit := package_details->>'packUnit';
  ELSE
    pack_size := product->'packSize';
    pack_unit := product->>'packUnit';
  END IF;
  stock_unit := CASE product->>'stockUnit'
    WHEN 'packages' THEN 'Packungen' WHEN 'cans' THEN 'Dosen'
    WHEN 'jars' THEN 'Gläser' WHEN 'bags' THEN 'Beutel'
    WHEN 'pieces' THEN 'Stück' WHEN 'cartons' THEN 'Kartons' END;
  remaining := public._reviewed_purchase_remaining(shopping,jsonb_build_object(
    'unit',stock_unit,'packSize',pack_size,
    'packUnit',CASE WHEN pack_unit='pieces' THEN 'Stk' ELSE pack_unit END
  ),packages);

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  IF create_product THEN
    INSERT INTO public.household_items(household_id,id,kind,data)
      VALUES(p_household_id,product_id,'product',product);
  END IF;
  resolved_stock_id := public._storage_v2_purchase_stock(p_household_id,
    jsonb_build_object('productId',product_id,'locationId',location_id,'packSize',pack_size,
      'packUnit',pack_unit,'packageCount',packages));
  IF resolved_stock_id IS NULL OR (stock_id IS NOT NULL AND resolved_stock_id IS DISTINCT FROM stock_id) THEN
    RAISE EXCEPTION 'Unexpected stock placement';
  END IF;
  stock_id := resolved_stock_id;
  IF remaining=0 THEN
    DELETE FROM public.household_items WHERE household_id=p_household_id AND id=shopping_id;
  ELSE
    UPDATE public.household_items SET data=jsonb_set(data,'{qty}',to_jsonb(remaining))
      WHERE household_id=p_household_id AND id=shopping_id;
  END IF;
  log_record := public._inventory_workflow_movement(p_household_id,'workflow:'||p_operation_id||':1',
    jsonb_build_object('name',product->>'name','unit',stock_unit,
      'location',coalesce(location->>'customName',CASE location->>'type'
        WHEN 'cabinet' THEN 'Schrank '||(location->>'number')
        WHEN 'refrigerator' THEN 'Kühlschrank' END)),
    'stock',packages,'in','Eingekauft (Einkaufsliste)');
  records := jsonb_build_array(jsonb_build_object('id',stock_id,'kind','stock'),
    jsonb_build_object('id',shopping_id,'kind','shopping'),log_record);
  DELETE FROM public.household_items
    WHERE household_id=p_household_id AND id='check:'||shopping_id AND kind='shopping'
      AND data->>'checkedFor'=shopping_id;
  IF FOUND THEN
    records := records || jsonb_build_array(jsonb_build_object('id','check:'||shopping_id,'kind','shopping'));
  END IF;
  IF create_product OR learn_packaging THEN
    records := records || jsonb_build_array(jsonb_build_object('id',product_id,'kind','product'));
  END IF;
  receipt := jsonb_build_object('action',action_name,'replayed',false,
    'remainingQuantity',remaining,'records',records);
  IF create_product OR use_existing_product THEN
    receipt := receipt || jsonb_build_object('stockId',stock_id,'productId',product_id);
  END IF;
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_normalized_recipe_purchase(uuid,uuid,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.confirm_normalized_recipe_purchase(uuid,uuid,jsonb) TO authenticated;
COMMIT;
