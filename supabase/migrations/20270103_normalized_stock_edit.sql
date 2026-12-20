-- Edit v2 stock details or consume one opened package without changing its placement.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.edit_normalized_stock(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'edit_normalized_stock';
  max_safe constant numeric := 9007199254740991;
  edit_keys constant text[] := ARRAY['name','closed','opened','openedRemaining','remainingEstimated','min','expiry','notes'];
  stock_id text := p_payload->>'stockId';
  mode text := p_payload->>'mode';
  requested jsonb := p_payload->'changes';
  expected jsonb := p_payload->'expected';
  observed jsonb;
  request_data jsonb;
  prior public.inventory_operations%ROWTYPE;
  stock jsonb;
  product jsonb;
  location jsonb;
  edited_stock jsonb;
  edited_name text;
  product_id text;
  closed_count numeric;
  opened_count numeric;
  pack_size numeric;
  remainder numeric;
  difference numeric;
  renamed boolean := false;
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
    OR NOT p_payload ?& ARRAY['stockId','mode','expected','changes']
    OR p_payload-ARRAY['stockId','mode','expected','changes']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'stockId') IS DISTINCT FROM 'string' OR nullif(btrim(stock_id),'') IS NULL
    OR coalesce(mode,'') NOT IN ('edit','consumeOpened')
    OR jsonb_typeof(expected) IS DISTINCT FROM 'object'
    OR (mode='consumeOpened' AND requested IS DISTINCT FROM 'null'::jsonb)
    OR (mode='edit' AND (jsonb_typeof(requested) IS DISTINCT FROM 'object'
      OR NOT requested ?& edit_keys OR requested-edit_keys<>'{}'::jsonb)) THEN
    RAISE EXCEPTION 'Invalid normalized stock edit' USING ERRCODE='22023';
  END IF;
  request_data := jsonb_build_object('action',action_name,'payload',p_payload);
  SELECT * INTO prior FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;
  SELECT data INTO stock FROM public.household_items
    WHERE household_id=p_household_id AND kind='stock' AND id=stock_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock not found' USING ERRCODE='P0002'; END IF;
  product_id := stock->>'productId';
  SELECT data INTO STRICT product FROM public.household_items
    WHERE household_id=p_household_id AND kind='product' AND id=product_id FOR UPDATE;
  SELECT data INTO STRICT location FROM public.household_items
    WHERE household_id=p_household_id AND kind='location' AND id=stock->>'locationId' FOR KEY SHARE;
  observed := jsonb_build_object(
    'productId',product_id,'locationId',stock->>'locationId','freezerBoxId',nullif(stock->>'freezerBoxId',''),
    'name',product->>'name','stockUnit',product->>'stockUnit','packSize',product->'packSize','packUnit',product->>'packUnit',
    'closed',stock->'closed','opened',stock->'opened','min',stock->'min','openedRemaining',stock->'openedRemaining',
    'remainingEstimated',coalesce(stock->'remainingEstimated','false'::jsonb),
    'expiry',coalesce(stock->>'expiry',''),'notes',coalesce(stock->>'notes',''));
  IF observed IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'Stock changed; reopen the editor' USING ERRCODE='PT409';
  END IF;

  IF mode='consumeOpened' THEN
    opened_count := public._inventory_number(stock->'opened',max_safe,true)-1;
    IF opened_count<0 THEN RAISE EXCEPTION 'No opened package available' USING ERRCODE='22023'; END IF;
    closed_count := public._inventory_number(stock->'closed',max_safe,true);
    edited_name := product->>'name';
    -- The total remainder does not identify which package was consumed.
    edited_stock := stock||jsonb_build_object('opened',opened_count,'openedRemaining',NULL,'remainingEstimated',false);
  ELSE
    edited_name := btrim(requested->>'name');
    IF jsonb_typeof(requested->'name') IS DISTINCT FROM 'string' OR coalesce(length(edited_name),0) NOT BETWEEN 1 AND 300
      OR jsonb_typeof(requested->'closed') IS DISTINCT FROM 'number'
      OR jsonb_typeof(requested->'opened') IS DISTINCT FROM 'number'
      OR jsonb_typeof(requested->'min') IS DISTINCT FROM 'number'
      OR jsonb_typeof(requested->'remainingEstimated') IS DISTINCT FROM 'boolean'
      OR jsonb_typeof(requested->'notes') IS DISTINCT FROM 'string' OR length(requested->>'notes')>2000
      OR jsonb_typeof(requested->'expiry') IS DISTINCT FROM 'string'
      OR (requested->>'expiry'<>'' AND requested->>'expiry' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') THEN
      RAISE EXCEPTION 'Invalid normalized stock fields' USING ERRCODE='22023';
    END IF;
    IF requested->>'expiry'<>'' THEN PERFORM (requested->>'expiry')::date; END IF;
    closed_count := public._inventory_number(requested->'closed',max_safe,true);
    opened_count := public._inventory_number(requested->'opened',max_safe,true);
    PERFORM public._inventory_number(requested->'min',max_safe,true);
    pack_size := (product->>'packSize')::numeric;
    IF closed_count+opened_count>max_safe OR (closed_count+opened_count)*pack_size>max_safe THEN
      RAISE EXCEPTION 'Stock amount exceeds safe range' USING ERRCODE='22023';
    END IF;
    IF requested->'openedRemaining' IS DISTINCT FROM 'null'::jsonb THEN
      IF jsonb_typeof(requested->'openedRemaining') IS DISTINCT FROM 'number' OR pack_size IS NULL OR opened_count=0 THEN
        RAISE EXCEPTION 'Invalid opened amount' USING ERRCODE='22023';
      END IF;
      remainder := public._inventory_number(requested->'openedRemaining',max_safe,product->>'packUnit'='pieces');
      IF remainder>opened_count*pack_size THEN
        RAISE EXCEPTION 'Opened amount exceeds capacity' USING ERRCODE='22023';
      END IF;
    ELSIF requested->'remainingEstimated'='true'::jsonb THEN
      RAISE EXCEPTION 'Missing estimated amount' USING ERRCODE='22023';
    END IF;

    renamed := edited_name IS DISTINCT FROM product->>'name';
    IF renamed AND EXISTS(SELECT 1 FROM public.household_items
      WHERE household_id=p_household_id AND kind='product' AND id<>product_id AND
        normalize(lower(btrim(regexp_replace(data->>'name','[[:space:]]+',' ','g'))),NFC)=
        normalize(lower(btrim(regexp_replace(edited_name,'[[:space:]]+',' ','g'))),NFC)) THEN
      RAISE EXCEPTION 'Product name already exists' USING ERRCODE='PT409';
    END IF;
    edited_stock := stock||(requested-'name');
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  records := jsonb_build_array(jsonb_build_object('id',stock_id,'kind','stock'));
  IF renamed THEN
    UPDATE public.household_items SET data=jsonb_set(data,'{name}',to_jsonb(edited_name)),client=NULL
      WHERE household_id=p_household_id AND id=product_id AND kind='product';
    records := records||jsonb_build_array(jsonb_build_object('id',product_id,'kind','product'));
  END IF;
  IF edited_stock IS DISTINCT FROM stock THEN
    UPDATE public.household_items SET data=edited_stock,client=NULL
      WHERE household_id=p_household_id AND id=stock_id AND kind='stock';
  END IF;
  difference := closed_count+opened_count-(stock->>'closed')::numeric-(stock->>'opened')::numeric;
  IF difference<>0 THEN
    records := records||jsonb_build_array(public._inventory_workflow_movement(p_household_id,'op:'||p_operation_id,
      jsonb_build_object('name',edited_name,'unit',CASE product->>'stockUnit'
        WHEN 'packages' THEN 'Packungen' WHEN 'cans' THEN 'Dosen' WHEN 'jars' THEN 'Gläser'
        WHEN 'bags' THEN 'Beutel' WHEN 'pieces' THEN 'Stück' WHEN 'cartons' THEN 'Kartons' END,
        'location',coalesce(location->>'customName',CASE location->>'type' WHEN 'cabinet' THEN 'Schrank '||(location->>'number')
          WHEN 'refrigerator' THEN 'Kühlschrank' END)),
      'stock',abs(difference),CASE WHEN difference<0 THEN 'out' ELSE 'in' END,
      CASE mode WHEN 'consumeOpened' THEN 'geöffnete Packung' ELSE 'Korrektur' END));
  END IF;

  receipt := jsonb_build_object('action',action_name,'replayed',false,'stockId',stock_id,
    'closed',closed_count,'opened',opened_count,'records',records);
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.edit_normalized_stock(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.edit_normalized_stock(uuid,uuid,jsonb) TO authenticated;
COMMIT;
