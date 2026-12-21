-- Permit removing an unpurchased recipe ingredient explicitly added to the shopping list.
-- Does not remove recipe ingredients or change the shopping edit/check rules.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.delete_normalized_manual_shopping_item(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'delete_normalized_manual_shopping_item';
  item_id text := p_payload->>'id';
  expected jsonb := p_payload->'expected';
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
  item jsonb;
  receipt jsonb;
  prefix constant text := 'physical-manual:';
  shortage_key jsonb;
  unit text;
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

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR p_payload-ARRAY['id','expected']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'id') IS DISTINCT FROM 'string' OR nullif(btrim(item_id),'') IS NULL
    OR jsonb_typeof(expected) IS DISTINCT FROM 'object' OR expected->>'id' IS DISTINCT FROM item_id
    OR jsonb_typeof(expected->'done') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'Invalid shopping removal request' USING ERRCODE='22023';
  END IF;

  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  SELECT data INTO item FROM public.household_items
    WHERE household_id=p_household_id AND id=item_id AND kind='shopping' FOR UPDATE;
  IF NOT FOUND OR item IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'Shopping row changed; refresh the list' USING ERRCODE='PT409';
  END IF;

  -- Block automatic entries and purchase history for both manual row types.
  IF item_id ~ '^(auto|rez|check|dismiss|bought|restock):'
    OR item-ARRAY['id','name','qty','done','unit','auto','note','stockId','productId','catalogProductId']<>'{}'::jsonb
    OR coalesce(item->'auto','false'::jsonb) IS DISTINCT FROM 'false'::jsonb
    OR item->>'stockId' IS NOT NULL OR item->>'productId' IS NOT NULL OR item->>'catalogProductId' IS NOT NULL
    OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string' OR nullif(btrim(item->>'name'),'') IS NULL
    OR jsonb_typeof(item->'qty') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'Shopping row is not a plain manual item' USING ERRCODE='PT409';
  END IF;
  IF public._inventory_number(item->'qty',9007199254740991,false)<=0 THEN
    RAISE EXCEPTION 'Shopping row quantity is invalid' USING ERRCODE='PT409';
  END IF;

  IF starts_with(item_id,prefix) THEN
    unit := item->>'unit';
    IF item->'done' IS DISTINCT FROM 'false'::jsonb
      OR jsonb_typeof(item->'unit') IS DISTINCT FROM 'string' OR unit NOT IN ('g','ml','Stk')
      OR char_length(item_id)>1024 OR char_length(item->>'name')>400 THEN
      RAISE EXCEPTION 'Shopping row is not a pending manual recipe ingredient' USING ERRCODE='PT409';
    END IF;
    BEGIN
      shortage_key := substr(item_id,length(prefix)+1)::jsonb;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'Invalid manual recipe ingredient identity' USING ERRCODE='PT409';
    END;
    IF jsonb_typeof(shortage_key) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid manual recipe ingredient identity' USING ERRCODE='PT409';
    END IF;
    IF jsonb_array_length(shortage_key)<>2 OR jsonb_typeof(shortage_key->0) IS DISTINCT FROM 'string'
      OR shortage_key->>0 IS DISTINCT FROM normalize(lower(btrim(regexp_replace(item->>'name','[[:space:]]+',' ','g'))),NFC)
      OR shortage_key->>1 IS DISTINCT FROM unit THEN
      RAISE EXCEPTION 'Invalid manual recipe ingredient identity' USING ERRCODE='PT409';
    END IF;
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  DELETE FROM public.household_items WHERE household_id=p_household_id AND id=item_id AND kind='shopping';

  receipt := jsonb_build_object('action',action_name,'replayed',false,'shoppingId',item_id,'deleted',true,
    'records',jsonb_build_array(jsonb_build_object('id',item_id,'kind','shopping')));
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_normalized_manual_shopping_item(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.delete_normalized_manual_shopping_item(uuid,uuid,jsonb) TO authenticated;
COMMIT;
