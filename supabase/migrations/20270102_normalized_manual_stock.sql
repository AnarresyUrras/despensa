-- Add new stock without recording a purchase or changing a household's contract.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.create_normalized_manual_stock(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'create_normalized_manual_stock';
  max_safe constant numeric := 9007199254740991;
  keys constant text[] := ARRAY['name','ean','locationId','freezerLayoutId','freezerBoxId','stockUnit',
    'packSize','packUnit','closed','opened','openedRemaining','remainingEstimated','min','expiry'];
  product_id text := 'product-'||p_operation_id;
  stock_id text := 'stock-'||p_operation_id;
  location_id text := p_payload->>'locationId';
  box_id text := p_payload->>'freezerBoxId';
  layout_id text := p_payload->>'freezerLayoutId';
  product_name text := btrim(p_payload->>'name');
  ean text := btrim(p_payload->>'ean');
  stock_unit text := p_payload->>'stockUnit';
  pack_unit text := p_payload->>'packUnit';
  closed_count numeric;
  opened_count numeric;
  pack_size numeric;
  remainder numeric;
  new_location boolean := false;
  location_count bigint;
  location jsonb;
  request_data jsonb;
  prior public.inventory_operations%ROWTYPE;
  product jsonb;
  stock jsonb;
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

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR NOT p_payload ?& keys OR p_payload-keys<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string' OR coalesce(length(product_name),0) NOT BETWEEN 1 AND 300
    OR jsonb_typeof(p_payload->'ean') IS DISTINCT FROM 'string' OR length(ean)>64
    OR coalesce(stock_unit,'') NOT IN ('packages','cans','jars','bags','pieces','cartons')
    OR jsonb_typeof(p_payload->'closed') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_payload->'opened') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_payload->'min') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_payload->'remainingEstimated') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(p_payload->'expiry') IS DISTINCT FROM 'string'
    OR (p_payload->>'expiry'<>'' AND p_payload->>'expiry' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
    OR jsonb_typeof(p_payload->'locationId') NOT IN ('string','null')
    OR jsonb_typeof(p_payload->'freezerLayoutId') NOT IN ('string','null')
    OR jsonb_typeof(p_payload->'freezerBoxId') NOT IN ('string','null')
    OR (location_id IS NULL AND (coalesce(box_id,'') !~ '^freezer-box:.+$' OR coalesce(layout_id,'') !~ '^freezer-layout:.+$'))
    OR (location_id IS NOT NULL AND (box_id IS NOT NULL OR layout_id IS NOT NULL
      OR location_id !~ '^loc-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')) THEN
    RAISE EXCEPTION 'Invalid manual stock data' USING ERRCODE='22023';
  END IF;
  IF p_payload->>'expiry'<>'' THEN
    PERFORM (p_payload->>'expiry')::date;
  END IF;
  closed_count := public._inventory_number(p_payload->'closed',max_safe,true);
  opened_count := public._inventory_number(p_payload->'opened',max_safe,true);
  PERFORM public._inventory_number(p_payload->'min',max_safe,true);
  IF closed_count+opened_count>max_safe THEN
    RAISE EXCEPTION 'Stock count exceeds safe range' USING ERRCODE='22023';
  END IF;
  IF p_payload->'packSize' IS DISTINCT FROM 'null'::jsonb OR pack_unit IS NOT NULL THEN
    IF jsonb_typeof(p_payload->'packSize') IS DISTINCT FROM 'number' OR coalesce(pack_unit,'') NOT IN ('g','ml','pieces') THEN
      RAISE EXCEPTION 'Invalid package metadata' USING ERRCODE='22023';
    END IF;
    pack_size := public._inventory_number(p_payload->'packSize',max_safe,pack_unit='pieces');
    IF pack_size<=0 OR (closed_count+opened_count)*pack_size>max_safe THEN
      RAISE EXCEPTION 'Invalid package amount' USING ERRCODE='22023';
    END IF;
  END IF;
  IF p_payload->'openedRemaining' IS DISTINCT FROM 'null'::jsonb THEN
    IF jsonb_typeof(p_payload->'openedRemaining') IS DISTINCT FROM 'number' OR pack_size IS NULL OR opened_count=0 THEN
      RAISE EXCEPTION 'Invalid opened amount' USING ERRCODE='22023';
    END IF;
    remainder := public._inventory_number(p_payload->'openedRemaining',max_safe,pack_unit='pieces');
    IF remainder>opened_count*pack_size THEN RAISE EXCEPTION 'Opened amount exceeds capacity' USING ERRCODE='22023'; END IF;
  ELSIF p_payload->'remainingEstimated'='true'::jsonb THEN
    RAISE EXCEPTION 'Missing estimated amount' USING ERRCODE='22023';
  END IF;

  request_data := jsonb_build_object('action',action_name,'payload',p_payload);
  SELECT * INTO prior FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;
  IF EXISTS(SELECT 1 FROM public.household_items WHERE household_id=p_household_id AND kind='product'
    AND ((ean<>'' AND btrim(data->>'ean')=ean) OR
      normalize(lower(btrim(regexp_replace(data->>'name','[[:space:]]+',' ','g'))),NFC)=
      normalize(lower(btrim(regexp_replace(product_name,'[[:space:]]+',' ','g'))),NFC))) THEN
    RAISE EXCEPTION 'Product name or barcode already exists' USING ERRCODE='PT409';
  END IF;

  IF box_id IS NOT NULL THEN
    PERFORM 1 FROM public.household_items i
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN i.kind='freezer_layout' THEN i.data->'compartments' ELSE '[]'::jsonb END) b
      WHERE i.household_id=p_household_id AND i.kind='freezer_layout' AND i.id=layout_id AND b->>'id'=box_id
      FOR SHARE OF i NOWAIT;
    IF NOT FOUND THEN RAISE EXCEPTION 'Selected box is not in this freezer' USING ERRCODE='PT409'; END IF;
    SELECT count(*),min(id) INTO location_count,location_id FROM public.household_items
      WHERE household_id=p_household_id AND kind='location' AND data->>'type'='custom'
        AND lower(btrim(data->>'customName'))='gefrierschrank';
    IF location_count>1 THEN RAISE EXCEPTION 'Ambiguous freezer location' USING ERRCODE='PT409'; END IF;
    IF location_count=0 THEN
      new_location := true;
      location_id := 'loc-'||p_operation_id;
      location := jsonb_build_object('id',location_id,'type','custom','customName','Gefrierschrank');
    END IF;
  END IF;
  IF NOT new_location THEN
    SELECT data INTO location FROM public.household_items
      WHERE household_id=p_household_id AND kind='location' AND id=location_id FOR KEY SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Selected location changed' USING ERRCODE='PT409'; END IF;
  END IF;

  product := jsonb_build_object('id',product_id,'name',product_name,'ean',ean,'categoryId',NULL,
    'defaultLocationId',location_id,'stockUnit',stock_unit,'packSize',pack_size,'packUnit',pack_unit);
  stock := jsonb_build_object('id',stock_id,'productId',product_id,'locationId',location_id,
    'closed',closed_count,'opened',opened_count,'openedRemaining',remainder,
    'remainingEstimated',p_payload->'remainingEstimated','min',p_payload->'min','expiry',p_payload->>'expiry');
  IF box_id IS NOT NULL THEN stock := stock||jsonb_build_object('freezerBoxId',box_id); END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  IF new_location THEN
    INSERT INTO public.household_items(household_id,id,kind,data)
      VALUES(p_household_id,location_id,'location',location);
  END IF;
  INSERT INTO public.household_items(household_id,id,kind,data)
    VALUES(p_household_id,product_id,'product',product),(p_household_id,stock_id,'stock',stock);

  records := jsonb_build_array(jsonb_build_object('id',product_id,'kind','product'),jsonb_build_object('id',stock_id,'kind','stock'));
  IF box_id IS NOT NULL THEN records := records||jsonb_build_array(jsonb_build_object('id',location_id,'kind','location')); END IF;
  IF closed_count+opened_count>0 THEN
    records := records||jsonb_build_array(public._inventory_workflow_movement(p_household_id,'op:'||p_operation_id,
      jsonb_build_object('name',product_name,'unit',CASE stock_unit WHEN 'packages' THEN 'Packungen' WHEN 'cans' THEN 'Dosen'
        WHEN 'jars' THEN 'Gläser' WHEN 'bags' THEN 'Beutel' WHEN 'pieces' THEN 'Stück' WHEN 'cartons' THEN 'Kartons' END,
        'location',coalesce(location->>'customName',CASE location->>'type' WHEN 'cabinet' THEN 'Schrank '||(location->>'number')
          WHEN 'refrigerator' THEN 'Kühlschrank' END)),
      'stock',closed_count+opened_count,'in','Neues Produkt'));
  END IF;
  receipt := jsonb_build_object('action',action_name,'replayed',false,'stockId',stock_id,'productId',product_id,
    'locationId',location_id,'freezerBoxId',box_id,'records',records);
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.create_normalized_manual_stock(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.create_normalized_manual_stock(uuid,uuid,jsonb) TO authenticated;
COMMIT;
