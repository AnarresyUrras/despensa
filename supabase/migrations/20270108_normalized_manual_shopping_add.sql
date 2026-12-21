-- Restore adding a plain manual shopping item in v2. Installation touches no household rows.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.add_normalized_manual_shopping_item(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'add_normalized_manual_shopping_item';
  item_id text := 'manual-shopping:'||p_operation_id;
  item_name text := p_payload->>'name';
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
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

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR p_payload-'name'<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string'
    OR char_length(item_name) NOT BETWEEN 1 AND 300
    OR item_name ~ '[[:cntrl:]]'
    OR item_name IS DISTINCT FROM btrim(item_name,
      U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') THEN
    RAISE EXCEPTION 'Invalid manual shopping item name' USING ERRCODE='22023';
  END IF;
  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  INSERT INTO public.household_items(household_id,id,kind,data,client)
    VALUES(p_household_id,item_id,'shopping',
      jsonb_build_object('id',item_id,'name',item_name,'qty',1,'done',false),NULL);

  receipt := jsonb_build_object('action',action_name,'replayed',false,'shoppingId',item_id,
    'records',jsonb_build_array(jsonb_build_object('id',item_id,'kind','shopping')));
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.add_normalized_manual_shopping_item(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.add_normalized_manual_shopping_item(uuid,uuid,jsonb) TO authenticated;
COMMIT;
