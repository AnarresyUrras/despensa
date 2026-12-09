-- DB-03 (#8): atomic cooking, catalog purchases and shopping completion.
-- Additive migration. Apply after the quantity-adjustment and meal-plan migrations.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Internal helpers are not callable by API roles.
CREATE FUNCTION public._inventory_number(value jsonb, maximum numeric, whole boolean)
RETURNS numeric LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE n numeric;
BEGIN
  IF jsonb_typeof(value) IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'Invalid inventory number' USING ERRCODE = '22023';
  END IF;
  n := (value #>> '{}')::numeric;
  IF n < 0 OR n > maximum OR (whole AND n <> trunc(n)) THEN
    RAISE EXCEPTION 'Invalid inventory number' USING ERRCODE = '22023';
  END IF;
  RETURN n;
END;
$$;

CREATE FUNCTION public._inventory_workflow_movement(
  hid uuid, movement_id text, item jsonb, scope_name text, amount numeric,
  direction_name text, movement_note text
) RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.household_items(household_id,id,kind,data,client)
    VALUES (hid,movement_id,'log',jsonb_build_object(
      'id',movement_id,'ts',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'scope',scope_name,'type',direction_name,'name',coalesce(item->>'name',''),
      'qty',amount,'count',1,'unit',CASE WHEN scope_name='stock' THEN coalesce(item->>'unit','') ELSE 'Portionen' END,
      'location',coalesce(item->>'location',''),'note',movement_note,
      'by',coalesce(split_part(auth.jwt()->>'email','@',1),'')
    ),NULL);
  RETURN jsonb_build_object('id',movement_id,'kind','log');
END;
$$;

CREATE FUNCTION public._apply_inventory_workflow(
  hid uuid, op_id uuid, action_name text, payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  request_data jsonb;
  previous public.inventory_operations%ROWTYPE;
  result_data jsonb;
  records jsonb := '[]'::jsonb;
  used jsonb := '[]'::jsonb;
  missing jsonb := '[]'::jsonb;
  item jsonb;
  meal jsonb;
  ingredient jsonb;
  stock jsonb;
  product jsonb;
  observation jsonb;
  purchase jsonb;
  target_id text;
  stock_id text;
  meal_id text;
  purchase_id text;
  shop_name text;
  desired_done boolean;
  closed_count numeric;
  opened_count numeric;
  total numeric;
  small numeric;
  medium_added numeric;
  small_added numeric;
  amount numeric;
  required numeric;
  taken_open numeric;
  taken_closed numeric;
  taken numeric;
  price numeric;
  observed_size numeric;
  pack_size numeric;
  usual numeric;
  log_index integer := 0;
  day_text text := ((clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date)::text;
  max_safe constant numeric := 9007199254740991;
BEGIN
  IF actor IS NULL OR hid IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id=hid AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  IF op_id IS NULL OR action_name IS NULL OR action_name NOT IN ('complete_cooking','register_purchase','set_shopping_done')
     OR jsonb_typeof(payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid inventory workflow' USING ERRCODE='22023';
  END IF;
  request_data := jsonb_build_object('action',action_name,'payload',payload);
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES (hid,op_id,actor,request_data)
    ON CONFLICT ON CONSTRAINT inventory_operations_pkey DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO STRICT previous FROM public.inventory_operations o
      WHERE o.household_id=hid AND o.operation_id=op_id;
    IF previous.actor_id <> actor OR previous.request IS DISTINCT FROM request_data THEN
      RAISE EXCEPTION 'Operation ID already used with different input' USING ERRCODE='22023';
    END IF;
    IF previous.result IS NULL THEN RAISE EXCEPTION 'Operation result missing' USING ERRCODE='XX000'; END IF;
    RETURN previous.result || jsonb_build_object('replayed',true);
  END IF;

  -- Serialize these workflows within a household, including creation of missing stock rows.
  -- NO KEY UPDATE is compatible with foreign-key key-share locks taken by the ledger.
  PERFORM 1 FROM public.households h WHERE h.id=hid FOR NO KEY UPDATE;
  -- Lock stock in a stable order before matching ingredients or creating stock.
  -- Quantity adjustment RPCs lock the same individual item rows.
  PERFORM 1 FROM public.household_items i WHERE i.household_id=hid AND i.kind='stock' ORDER BY i.id FOR UPDATE;

  IF action_name='complete_cooking' THEN
    target_id := payload#>>'{cook,id}';
    medium_added := public._inventory_number(payload->'medium',max_safe,true);
    small_added := public._inventory_number(payload->'small',max_safe,true);
    IF target_id IS NULL OR medium_added+small_added>max_safe THEN
      RAISE EXCEPTION 'Invalid cooking request' USING ERRCODE='22023';
    END IF;
    SELECT i.data INTO item FROM public.household_items i
      WHERE i.household_id=hid AND i.id=target_id AND i.kind='cook' FOR UPDATE;
    IF NOT FOUND OR item IS DISTINCT FROM payload->'cook' THEN
      RAISE EXCEPTION 'Cooking entry was already completed or changed' USING ERRCODE='22023';
    END IF;
    meal_id := item->>'mealId';
    SELECT i.data INTO meal FROM public.household_items i
      WHERE i.household_id=hid AND i.id=meal_id AND i.kind='meal' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Recipe not found' USING ERRCODE='P0002'; END IF;
    total := public._inventory_number(meal->'portions',max_safe,true);
    small := public._inventory_number(coalesce(meal->'small','0'::jsonb),max_safe,true);
    IF small>total OR total+medium_added+small_added>max_safe THEN
      RAISE EXCEPTION 'Invalid stored portions' USING ERRCODE='22023';
    END IF;
    IF medium_added+small_added>0 THEN
      IF total=0 THEN meal := jsonb_set(meal,'{date}',to_jsonb(day_text)); END IF;
      meal := jsonb_set(jsonb_set(meal,'{portions}',to_jsonb(total+medium_added+small_added)),
        '{small}',to_jsonb(small+small_added));
      UPDATE public.household_items i SET data=meal,client=NULL WHERE i.household_id=hid AND i.id=meal_id;
      log_index := log_index+1;
      records := records || jsonb_build_array(public._inventory_workflow_movement(hid,
        'workflow:'||op_id::text||':'||log_index,meal,'freezer',medium_added+small_added,'in','Gekocht (Wochenrezept)'));
    END IF;
    records := records || jsonb_build_array(jsonb_build_object('id',meal_id,'kind','meal'));

    IF meal ? 'ingredients' AND jsonb_typeof(meal->'ingredients') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid stored ingredients' USING ERRCODE='22023';
    END IF;
    FOR ingredient IN SELECT value FROM jsonb_array_elements(coalesce(meal->'ingredients','[]'::jsonb)) LOOP
      required := public._inventory_number(ingredient->'qty',max_safe,true);
      IF required=0 THEN RAISE EXCEPTION 'Invalid ingredient quantity' USING ERRCODE='22023'; END IF;
      -- Preserve the existing ID-first and name-fallback matching behavior.
      SELECT i.id,i.data INTO stock_id,stock FROM public.household_items i
        WHERE i.household_id=hid AND i.kind='stock' AND
          (i.id=ingredient->>'stockId' OR (btrim(coalesce(ingredient->>'name',''))<>'' AND
            lower(btrim(i.data->>'name'))=lower(btrim(ingredient->>'name'))))
        ORDER BY CASE WHEN i.id=ingredient->>'stockId' THEN 0 ELSE 1 END,i.seq LIMIT 1 FOR UPDATE;
      IF NOT FOUND THEN CONTINUE; END IF; -- Untracked ingredients remain untracked.
      closed_count := public._inventory_number(stock->'closed',max_safe,false);
      opened_count := public._inventory_number(stock->'opened',max_safe,false);
      taken_open := least(opened_count,required);
      taken_closed := least(closed_count,required-taken_open);
      taken := taken_open+taken_closed;
      IF taken>0 THEN
        stock := jsonb_set(jsonb_set(stock,'{opened}',to_jsonb(opened_count-taken_open)),
          '{closed}',to_jsonb(closed_count-taken_closed));
        UPDATE public.household_items i SET data=stock,client=NULL WHERE i.household_id=hid AND i.id=stock_id;
        records := records || jsonb_build_array(jsonb_build_object('id',stock_id,'kind','stock'));
        log_index := log_index+1;
        records := records || jsonb_build_array(public._inventory_workflow_movement(hid,
          'workflow:'||op_id::text||':'||log_index,stock,'stock',taken,'out','Gekocht: '||coalesce(meal->>'name','')));
        used := used || jsonb_build_array(coalesce(stock->>'name','')||' ×'||taken::text);
      END IF;
      IF taken<required THEN missing := missing || jsonb_build_array(jsonb_build_object('name',coalesce(stock->>'name',''),'qty',required-taken)); END IF;
    END LOOP;
    DELETE FROM public.household_items i WHERE i.household_id=hid AND i.id=target_id AND i.kind='cook';
    records := records || jsonb_build_array(jsonb_build_object('id',target_id,'kind','cook'));

  ELSIF action_name='register_purchase' THEN
    target_id := payload->>'productId';
    shop_name := payload->>'shop';
    amount := public._inventory_number(payload->'qty',max_safe,true);
    IF amount=0 OR btrim(coalesce(shop_name,''))='' OR btrim(coalesce(target_id,''))='' THEN
      RAISE EXCEPTION 'Invalid purchase request' USING ERRCODE='22023';
    END IF;
    SELECT i.data INTO product FROM public.household_items i
      WHERE i.household_id=hid AND i.id=target_id AND i.kind='catalog' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Catalog product not found' USING ERRCODE='P0002'; END IF;
    -- Verify the chosen observation still matches the latest recorded price for the store.
    SELECT h.value INTO observation FROM jsonb_array_elements(coalesce(product->'priceHistory','[]'::jsonb)) WITH ORDINALITY h(value,pos)
      WHERE lower(h.value->>'shop')=lower(shop_name) ORDER BY h.pos DESC LIMIT 1;
    IF NOT FOUND OR observation IS DISTINCT FROM payload->'observation' THEN
      RAISE EXCEPTION 'Price has changed; review the purchase' USING ERRCODE='22023';
    END IF;
    price := public._inventory_number(observation->'price',max_safe,false);
    pack_size := public._inventory_number(coalesce(product->'packSize','1'::jsonb),max_safe,false);
    observed_size := public._inventory_number(coalesce(observation->'size','0'::jsonb),max_safe,false);
    usual := public._inventory_number(coalesce(product->'usualPrice','0'::jsonb),max_safe,false);
    IF price<=0 OR pack_size<=0 THEN RAISE EXCEPTION 'Invalid purchase price' USING ERRCODE='22023'; END IF;
    IF observed_size>0 THEN price := price/observed_size*pack_size; END IF;
    IF price>max_safe OR price*amount>max_safe THEN RAISE EXCEPTION 'Invalid purchase total' USING ERRCODE='22023'; END IF;
    IF btrim(coalesce(product->>'name',''))='' OR btrim(coalesce(product->>'defaultLocation',''))='' THEN
      RAISE EXCEPTION 'Invalid catalog product' USING ERRCODE='22023';
    END IF;
    SELECT i.id,i.data INTO stock_id,stock FROM public.household_items i
      WHERE i.household_id=hid AND i.kind='stock' AND i.data->>'name'=product->>'name'
        AND i.data->>'location'=product->>'defaultLocation' ORDER BY i.seq LIMIT 1 FOR UPDATE;
    IF FOUND THEN
      closed_count := public._inventory_number(stock->'closed',max_safe,false);
      PERFORM public._inventory_number(stock->'opened',max_safe,false);
      IF closed_count+amount>max_safe THEN RAISE EXCEPTION 'Invalid stock total' USING ERRCODE='22023'; END IF;
      stock := jsonb_set(stock,'{closed}',to_jsonb(closed_count+amount));
      UPDATE public.household_items i SET data=stock,client=NULL WHERE i.household_id=hid AND i.id=stock_id;
    ELSE
      stock_id := gen_random_uuid()::text;
      stock := jsonb_build_object('id',stock_id,'name',product->>'name','location',product->>'defaultLocation',
        'closed',amount,'opened',0,'unit','Packungen','expiry','','notes','','min',0,'ean',coalesce(product->>'ean',''));
      INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(hid,stock_id,'stock',stock,NULL);
    END IF;
    purchase_id := 'purchase:'||op_id::text;
    purchase := jsonb_build_object('id',purchase_id,'date',day_text,'shop',shop_name,'name',product->>'name',
      'productId',target_id,'qty',amount,'price',round(price,2),'usual',usual,'saving',greatest(0,(usual-price)*amount));
    INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(hid,purchase_id,'purchase',purchase,NULL);
    records := jsonb_build_array(jsonb_build_object('id',stock_id,'kind','stock'),jsonb_build_object('id',purchase_id,'kind','purchase'),
      public._inventory_workflow_movement(hid,'workflow:'||op_id::text||':1',stock,'stock',amount,'in','Eingekauft bei '||shop_name));

  ELSE -- set_shopping_done
    target_id := payload#>>'{shopping,id}';
    IF target_id IS NULL OR jsonb_typeof(payload->'done') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'Invalid shopping completion' USING ERRCODE='22023';
    END IF;
    desired_done := (payload->>'done')::boolean;
    SELECT i.data INTO item FROM public.household_items i
      WHERE i.household_id=hid AND i.id=target_id AND i.kind='shopping' FOR UPDATE;
    IF NOT FOUND OR item IS DISTINCT FROM payload->'shopping' OR jsonb_typeof(item->'done') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'Shopping entry changed; review the list' USING ERRCODE='22023';
    END IF;
    IF desired_done IS DISTINCT FROM (item->>'done')::boolean THEN
      amount := public._inventory_number(item->'qty',max_safe,false);
      IF amount=0 THEN RAISE EXCEPTION 'Invalid shopping quantity' USING ERRCODE='22023'; END IF;
      stock_id := item->>'stockId';
      IF stock_id IS NOT NULL AND stock_id<>'' THEN
        SELECT i.data INTO stock FROM public.household_items i
          WHERE i.household_id=hid AND i.id=stock_id AND i.kind='stock' FOR UPDATE;
        IF FOUND THEN
          closed_count := public._inventory_number(stock->'closed',max_safe,false);
          PERFORM public._inventory_number(stock->'opened',max_safe,false);
          taken := CASE WHEN desired_done THEN amount ELSE least(closed_count,amount) END;
          total := closed_count + CASE WHEN desired_done THEN taken ELSE -taken END;
          IF total>max_safe THEN RAISE EXCEPTION 'Invalid stock total' USING ERRCODE='22023'; END IF;
          IF taken>0 THEN
            stock := jsonb_set(stock,'{closed}',to_jsonb(total));
            UPDATE public.household_items i SET data=stock,client=NULL WHERE i.household_id=hid AND i.id=stock_id;
            records := records || jsonb_build_array(jsonb_build_object('id',stock_id,'kind','stock'),
              public._inventory_workflow_movement(hid,'workflow:'||op_id::text||':1',stock,'stock',taken,
                CASE WHEN desired_done THEN 'in' ELSE 'out' END,CASE WHEN desired_done THEN 'Eingekauft (Einkaufsliste)' ELSE 'Einkauf rückgängig' END));
          END IF;
        END IF;
      END IF;
      UPDATE public.household_items i SET data=jsonb_set(item,'{done}',to_jsonb(desired_done)),client=NULL
        WHERE i.household_id=hid AND i.id=target_id;
    END IF;
    records := records || jsonb_build_array(jsonb_build_object('id',target_id,'kind','shopping'));
  END IF;
  -- Multiple recipe ingredients may refer to the same stock record.
  SELECT coalesce(jsonb_agg(DISTINCT r.value),'[]'::jsonb) INTO records FROM jsonb_array_elements(records) r(value);
  result_data := jsonb_build_object('action',action_name,'records',records,'used',used,'missing',missing,'replayed',false);
  UPDATE public.inventory_operations o SET result=result_data WHERE o.household_id=hid AND o.operation_id=op_id;
  RETURN result_data;
END;
$$;

CREATE FUNCTION public.complete_cooking(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public._apply_inventory_workflow($1,$2,'complete_cooking',$3);
$$;
CREATE FUNCTION public.register_purchase(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public._apply_inventory_workflow($1,$2,'register_purchase',$3);
$$;
CREATE FUNCTION public.set_shopping_done(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public._apply_inventory_workflow($1,$2,'set_shopping_done',$3);
$$;
REVOKE ALL ON FUNCTION public._inventory_number(jsonb,numeric,boolean),
  public._inventory_workflow_movement(uuid,text,jsonb,text,numeric,text,text),
  public._apply_inventory_workflow(uuid,uuid,text,jsonb),
  public.complete_cooking(uuid,uuid,jsonb),public.register_purchase(uuid,uuid,jsonb),public.set_shopping_done(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.complete_cooking(uuid,uuid,jsonb),public.register_purchase(uuid,uuid,jsonb),
  public.set_shopping_done(uuid,uuid,jsonb) TO authenticated;
COMMIT;
