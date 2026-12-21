-- Restore linked restock checks and package confirmation without changing
-- general linked shopping, recording an expense, or editing product metadata.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.mutate_normalized_restock_shopping_item(
  p_household_id uuid,p_operation_id uuid,p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid:=auth.uid();
  action_name constant text:='mutate_normalized_restock_shopping_item';
  mode_name text:=p_payload->>'mode';
  expected jsonb:=p_payload->'shopping';
  item_id text:=expected->>'id';
  check_id text:='check:'||item_id;
  expected_check jsonb:=nullif(p_payload->'expectedCheck','null'::jsonb);
  target jsonb:=p_payload->'target';
  stock_id text:=expected->>'stockId';
  product_id text:=expected->>'productId';
  item jsonb;
  checked_row jsonb;
  stock jsonb;
  product jsonb;
  canonical_unit text;
  requested jsonb:=p_payload->'checked';
  qty numeric;
  packages numeric;
  remaining numeric;
  closed_count numeric;
  max_safe constant numeric:=9007199254740991;
  request_data jsonb:=jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
  records jsonb;
  receipt jsonb;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL OR p_operation_id IS NULL THEN
    RAISE EXCEPTION 'Authentication and operation ID required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts
    WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_payload->'mode') IS DISTINCT FROM 'string' OR mode_name NOT IN ('check','purchase')
    OR jsonb_typeof(expected) IS DISTINCT FROM 'object' OR item_id IS NULL
    OR item_id !~ '^restock:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR jsonb_typeof(expected->'stockId') IS DISTINCT FROM 'string' OR nullif(btrim(stock_id),'') IS NULL
    OR jsonb_typeof(expected->'productId') IS DISTINCT FROM 'string' OR nullif(btrim(product_id),'') IS NULL
    OR NOT p_payload ? 'expectedCheck'
    OR (expected_check IS NOT NULL AND (jsonb_typeof(expected_check) IS DISTINCT FROM 'object'
      OR expected_check->>'id' IS DISTINCT FROM check_id OR expected_check->>'checkedFor' IS DISTINCT FROM item_id))
    OR (mode_name='check' AND (p_payload-ARRAY['mode','shopping','expectedCheck','checked']<>'{}'::jsonb
      OR jsonb_typeof(requested) IS DISTINCT FROM 'boolean'))
    OR (mode_name='purchase' AND (p_payload-ARRAY['mode','shopping','expectedCheck','target','packages']<>'{}'::jsonb
      OR jsonb_typeof(target) IS DISTINCT FROM 'object')) THEN
    RAISE EXCEPTION 'Invalid restock decision' USING ERRCODE='22023';
  END IF;
  SELECT * INTO prior FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  SELECT data INTO item FROM public.household_items
    WHERE household_id=p_household_id AND id=item_id AND kind='shopping' FOR UPDATE;
  SELECT data INTO checked_row FROM public.household_items
    WHERE household_id=p_household_id AND id=check_id AND kind='shopping' FOR UPDATE;
  IF item IS DISTINCT FROM expected OR checked_row IS DISTINCT FROM expected_check
    OR item->'done' IS DISTINCT FROM 'false'::jsonb OR coalesce(item->'auto','false'::jsonb)<>'false'::jsonb
    OR item ?| ARRAY['checkedFor','dismissalFor','catalogProductId']
    OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string' OR nullif(btrim(item->>'name'),'') IS NULL
    OR jsonb_typeof(item->'unit') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'Restock request or check changed' USING ERRCODE='PT409';
  END IF;
  qty:=public._inventory_number(item->'qty',max_safe,true);
  IF qty=0 THEN RAISE EXCEPTION 'No restock quantity' USING ERRCODE='PT409'; END IF;

  SELECT data INTO stock FROM public.household_items
    WHERE household_id=p_household_id AND id=stock_id AND kind='stock' FOR UPDATE;
  SELECT data INTO product FROM public.household_items
    WHERE household_id=p_household_id AND id=product_id AND kind='product' FOR KEY SHARE;
  canonical_unit:=CASE public._shopping_unit(item->>'unit')
    WHEN 'Packungen' THEN 'packages' WHEN 'Dosen' THEN 'cans' WHEN 'Gläser' THEN 'jars'
    WHEN 'Beutel' THEN 'bags' WHEN 'Stück' THEN 'pieces' WHEN 'Kartons' THEN 'cartons' ELSE item->>'unit' END;
  IF stock IS NULL OR product IS NULL OR stock->>'productId' IS DISTINCT FROM product_id
    OR canonical_unit IS DISTINCT FROM product->>'stockUnit' THEN
    RAISE EXCEPTION 'Restock product, placement or unit changed' USING ERRCODE='PT409';
  END IF;

  IF mode_name='purchase' THEN
    IF target IS DISTINCT FROM jsonb_build_object(
      'stockId',stock_id,'productId',product_id,'locationId',stock->>'locationId','stockUnit',canonical_unit
    ) THEN RAISE EXCEPTION 'Restock purchase target changed' USING ERRCODE='PT409'; END IF;
    packages:=public._inventory_number(p_payload->'packages',max_safe,true);
    closed_count:=public._inventory_number(stock->'closed',max_safe,true)+packages;
    IF packages=0 OR closed_count+public._inventory_number(stock->'opened',max_safe,true)>max_safe THEN
      RAISE EXCEPTION 'Invalid purchase quantity' USING ERRCODE='22023';
    END IF;
    remaining:=greatest(0,qty-packages);
  ELSIF requested='false'::jsonb AND checked_row IS NULL THEN
    RAISE EXCEPTION 'Restock request is no longer checked' USING ERRCODE='PT409';
  END IF;

  INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  records:=jsonb_build_array(jsonb_build_object('id',check_id,'kind','shopping'));
  receipt:=jsonb_build_object('action',action_name,'replayed',false,'shoppingId',item_id,'mode',mode_name);
  IF mode_name='check' THEN
    IF requested='true'::jsonb THEN
      INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES
        (p_household_id,check_id,'shopping',jsonb_build_object('id',check_id,'checkedFor',item_id,
          'decisionToken',p_operation_id,'name',item->>'name','qty',qty,'unit',item->>'unit','auto',true,'done',false),NULL)
      ON CONFLICT(household_id,id) DO UPDATE SET data=excluded.data,client=NULL;
    ELSE
      DELETE FROM public.household_items WHERE household_id=p_household_id AND id=check_id AND kind='shopping';
    END IF;
    receipt:=receipt||jsonb_build_object('checked',requested);
  ELSE
    UPDATE public.household_items SET data=jsonb_set(data,'{closed}',to_jsonb(closed_count)),client=NULL
      WHERE household_id=p_household_id AND id=stock_id AND kind='stock';
    DELETE FROM public.household_items WHERE household_id=p_household_id AND id=check_id AND kind='shopping';
    IF remaining=0 THEN
      DELETE FROM public.household_items WHERE household_id=p_household_id AND id=item_id AND kind='shopping';
    ELSE
      UPDATE public.household_items SET data=jsonb_set(data,'{qty}',to_jsonb(remaining)),client=NULL
        WHERE household_id=p_household_id AND id=item_id AND kind='shopping';
    END IF;
    records:=records||jsonb_build_array(jsonb_build_object('id',item_id,'kind','shopping'),
      jsonb_build_object('id',stock_id,'kind','stock'),
      public._inventory_workflow_movement(p_household_id,'workflow:'||p_operation_id||':1',
        public._storage_v2_consumption_view(p_household_id,stock),'stock',packages,'in','Eingekauft (Einkaufsliste)'));
    receipt:=receipt||jsonb_build_object('addedPackages',packages,'remainingQuantity',remaining);
  END IF;
  receipt:=receipt||jsonb_build_object('records',records);
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.mutate_normalized_restock_shopping_item(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mutate_normalized_restock_shopping_item(uuid,uuid,jsonb) TO authenticated;
COMMIT;
