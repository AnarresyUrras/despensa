-- DB-03: remaining inventory entry points. Requires atomic_cooking_purchases.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public._apply_inventory_workflow(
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
  item_kind text;
  change_key text;
  current_value jsonb;
  expected_value jsonb;
  old_amount numeric;
  new_amount numeric;
  permitted_keys text[];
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
  IF op_id IS NULL OR action_name IS NULL OR action_name NOT IN ('complete_cooking','register_purchase','set_shopping_done','recook_meal','create_cooked_meal','edit_inventory_item','delete_inventory_item','create_stock','add_catalog_stock')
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

  IF action_name IN ('complete_cooking','recook_meal','create_cooked_meal') THEN
    IF action_name='complete_cooking' THEN
      target_id := payload#>>'{cook,id}';
      SELECT i.data INTO item FROM public.household_items i
        WHERE i.household_id=hid AND i.id=target_id AND i.kind='cook' FOR UPDATE;
      IF NOT FOUND OR item IS DISTINCT FROM payload->'cook' THEN
        RAISE EXCEPTION 'Cooking entry was already completed or changed' USING ERRCODE='22023';
      END IF;
      meal_id := item->>'mealId';
    ELSIF action_name='recook_meal' THEN
      meal_id := payload->>'mealId';
    ELSE
      meal := payload->'meal';
      meal_id := meal->>'id';
      IF jsonb_typeof(meal) IS DISTINCT FROM 'object' OR btrim(coalesce(meal_id,''))=''
         OR btrim(coalesce(meal->>'name',''))='' OR jsonb_typeof(meal->'date') IS DISTINCT FROM 'string' THEN
        RAISE EXCEPTION 'Invalid new cooked meal' USING ERRCODE='22023';
      END IF;
      -- Derive the new quantities from the supplied batch, then start at zero.
      medium_added := public._inventory_number(meal->'portions',max_safe,true)
        - public._inventory_number(coalesce(meal->'small','0'::jsonb),max_safe,true);
      small_added := public._inventory_number(coalesce(meal->'small','0'::jsonb),max_safe,true);
      IF medium_added<0 THEN RAISE EXCEPTION 'Invalid new cooked portions' USING ERRCODE='22023'; END IF;
      meal := jsonb_set(jsonb_set(meal,'{portions}','0'::jsonb),'{small}','0'::jsonb);
      INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(hid,meal_id,'meal',meal,NULL)
        ON CONFLICT (household_id,id) DO NOTHING;
      IF NOT FOUND THEN RAISE EXCEPTION 'Meal ID already exists' USING ERRCODE='22023'; END IF;
    END IF;
    IF action_name<>'create_cooked_meal' THEN
      medium_added := public._inventory_number(payload->'medium',max_safe,true);
      small_added := public._inventory_number(payload->'small',max_safe,true);
      SELECT i.data INTO meal FROM public.household_items i
        WHERE i.household_id=hid AND i.id=meal_id AND i.kind='meal' FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Recipe not found' USING ERRCODE='P0002'; END IF;
    END IF;
    IF medium_added+small_added>max_safe OR (action_name='recook_meal' AND medium_added+small_added=0) THEN
      RAISE EXCEPTION 'Invalid cooking request' USING ERRCODE='22023';
    END IF;
    total := public._inventory_number(meal->'portions',max_safe,true);
    small := public._inventory_number(coalesce(meal->'small','0'::jsonb),max_safe,true);
    IF action_name='recook_meal' AND total<>0 THEN
      RAISE EXCEPTION 'Recipe is no longer empty; review current portions' USING ERRCODE='22023';
    END IF;
    IF small>total OR total+medium_added+small_added>max_safe THEN
      RAISE EXCEPTION 'Invalid stored portions' USING ERRCODE='22023';
    END IF;
    IF medium_added+small_added>0 THEN
      IF total=0 AND action_name<>'create_cooked_meal' THEN meal := jsonb_set(meal,'{date}',to_jsonb(day_text)); END IF;
      meal := jsonb_set(jsonb_set(meal,'{portions}',to_jsonb(total+medium_added+small_added)),
        '{small}',to_jsonb(small+small_added));
      UPDATE public.household_items i SET data=meal,client=NULL WHERE i.household_id=hid AND i.id=meal_id;
      log_index := log_index+1;
      records := records || jsonb_build_array(public._inventory_workflow_movement(hid,
        'workflow:'||op_id::text||':'||log_index,meal,'freezer',medium_added+small_added,'in',CASE action_name WHEN 'recook_meal' THEN 'Neu zubereitet' WHEN 'create_cooked_meal' THEN 'Neues Gericht' ELSE 'Gekocht (Wochenrezept)' END));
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
    IF action_name='complete_cooking' THEN
      DELETE FROM public.household_items i WHERE i.household_id=hid AND i.id=target_id AND i.kind='cook';
      records := records || jsonb_build_array(jsonb_build_object('id',target_id,'kind','cook'));
    END IF;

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

  ELSIF action_name IN ('create_stock','add_catalog_stock') THEN
    IF action_name='create_stock' THEN
      stock := payload->'stock';
      stock_id := stock->>'id';
      IF jsonb_typeof(stock) IS DISTINCT FROM 'object' OR btrim(coalesce(stock_id,''))=''
         OR btrim(coalesce(stock->>'name',''))='' OR btrim(coalesce(stock->>'location',''))='' THEN
        RAISE EXCEPTION 'Invalid new stock' USING ERRCODE='22023';
      END IF;
      amount := public._inventory_number(stock->'closed',max_safe,false)+public._inventory_number(stock->'opened',max_safe,false);
      PERFORM public._inventory_number(coalesce(stock->'min','0'::jsonb),max_safe,false);
      IF amount>max_safe THEN RAISE EXCEPTION 'Invalid stock total' USING ERRCODE='22023'; END IF;
      INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(hid,stock_id,'stock',stock,NULL)
        ON CONFLICT (household_id,id) DO NOTHING;
      IF NOT FOUND THEN RAISE EXCEPTION 'Stock ID already exists' USING ERRCODE='22023'; END IF;
    ELSE
      target_id := payload->>'productId';
      SELECT i.data INTO product FROM public.household_items i
        WHERE i.household_id=hid AND i.id=target_id AND i.kind='catalog' FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Catalog product not found' USING ERRCODE='P0002'; END IF;
      IF btrim(coalesce(product->>'name',''))='' OR btrim(coalesce(product->>'defaultLocation',''))='' THEN
        RAISE EXCEPTION 'Invalid catalog product' USING ERRCODE='22023';
      END IF;
      amount := 1;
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
    END IF;
    records := jsonb_build_array(jsonb_build_object('id',stock_id,'kind','stock'));
    IF amount>0 THEN
      records := records || jsonb_build_array(public._inventory_workflow_movement(hid,
        'workflow:'||op_id::text||':1',stock,'stock',amount,'in',
        CASE WHEN action_name='create_stock' THEN 'Neues Produkt' ELSE 'Aus Angebote' END));
    END IF;

  ELSIF action_name IN ('edit_inventory_item','delete_inventory_item') THEN
    target_id := payload->>'id';
    item_kind := payload->>'kind';
    IF item_kind IS NULL OR item_kind NOT IN ('stock','meal') OR btrim(coalesce(target_id,''))=''
       OR jsonb_typeof(payload->'expected') IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Invalid inventory edit' USING ERRCODE='22023';
    END IF;
    SELECT i.data INTO item FROM public.household_items i
      WHERE i.household_id=hid AND i.id=target_id AND i.kind=item_kind FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Inventory item not found' USING ERRCODE='P0002'; END IF;
    IF item_kind='stock' THEN
      permitted_keys := ARRAY['name','location','closed','opened','unit','expiry','min','notes'];
      closed_count := public._inventory_number(item->'closed',max_safe,false);
      opened_count := public._inventory_number(item->'opened',max_safe,false);
      IF closed_count IS DISTINCT FROM public._inventory_number(payload#>'{expected,closed}',max_safe,false)
         OR opened_count IS DISTINCT FROM public._inventory_number(payload#>'{expected,opened}',max_safe,false) THEN
        RAISE EXCEPTION 'Stock changed; reopen the edit form' USING ERRCODE='22023';
      END IF;
      old_amount := closed_count+opened_count;
    ELSE
      permitted_keys := ARRAY['name','date','portions','small','location','box','category','recipeUrl','recipeText','photoPath','pdfPath','ingredients'];
      total := public._inventory_number(item->'portions',max_safe,true);
      small := public._inventory_number(coalesce(item->'small','0'::jsonb),max_safe,true);
      IF small>total OR total IS DISTINCT FROM public._inventory_number(payload#>'{expected,portions}',max_safe,true)
         OR small IS DISTINCT FROM public._inventory_number(payload#>'{expected,small}',max_safe,true) THEN
        RAISE EXCEPTION 'Portions changed; reopen the edit form' USING ERRCODE='22023';
      END IF;
      old_amount := total;
    END IF;
    IF action_name='edit_inventory_item' THEN
      IF jsonb_typeof(payload->'changes') IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Invalid inventory edit fields' USING ERRCODE='22023';
      END IF;
      FOR change_key IN SELECT jsonb_object_keys(payload->'changes') LOOP
        IF NOT change_key=ANY(permitted_keys) OR NOT (payload->'expected' ? change_key) THEN
          RAISE EXCEPTION 'Invalid inventory edit field' USING ERRCODE='22023';
        END IF;
        current_value := item->change_key;
        expected_value := payload->'expected'->change_key;
        -- Old rows can omit optional fields that the client normalizes to defaults.
        IF current_value IS NULL AND (expected_value IN ('""'::jsonb,'0'::jsonb,'[]'::jsonb,'null'::jsonb)) THEN
          current_value := expected_value;
        END IF;
        IF current_value IS DISTINCT FROM expected_value THEN
          RAISE EXCEPTION 'Inventory item changed; reopen the edit form' USING ERRCODE='22023';
        END IF;
        IF change_key=ANY(ARRAY['closed','opened','min','portions','small']) THEN
          PERFORM public._inventory_number(payload->'changes'->change_key,max_safe,change_key IN ('portions','small'));
        ELSIF change_key='ingredients' THEN
          IF jsonb_typeof(payload->'changes'->change_key) IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'Invalid ingredients' USING ERRCODE='22023';
          END IF;
          FOR ingredient IN SELECT value FROM jsonb_array_elements(payload->'changes'->change_key) LOOP
            IF public._inventory_number(ingredient->'qty',max_safe,true)=0 THEN
              RAISE EXCEPTION 'Invalid ingredient quantity' USING ERRCODE='22023';
            END IF;
          END LOOP;
        ELSIF jsonb_typeof(payload->'changes'->change_key) IS DISTINCT FROM 'string' THEN
          RAISE EXCEPTION 'Invalid inventory edit value' USING ERRCODE='22023';
        END IF;
      END LOOP;
      item := item || (payload->'changes');
      IF item_kind='stock' THEN
        new_amount := public._inventory_number(item->'closed',max_safe,false)+public._inventory_number(item->'opened',max_safe,false);
      ELSE
        new_amount := public._inventory_number(item->'portions',max_safe,true);
        IF public._inventory_number(coalesce(item->'small','0'::jsonb),max_safe,true)>new_amount THEN
          RAISE EXCEPTION 'Invalid small portions' USING ERRCODE='22023';
        END IF;
      END IF;
      IF btrim(coalesce(item->>'name',''))='' OR new_amount>max_safe THEN
        RAISE EXCEPTION 'Invalid edited inventory' USING ERRCODE='22023';
      END IF;
      UPDATE public.household_items i SET data=item,client=NULL WHERE i.household_id=hid AND i.id=target_id;
    ELSE
      new_amount := 0;
      DELETE FROM public.household_items i WHERE i.household_id=hid AND i.id=target_id AND i.kind=item_kind;
    END IF;
    records := jsonb_build_array(jsonb_build_object('id',target_id,'kind',item_kind));
    IF new_amount<>old_amount THEN
      records := records || jsonb_build_array(public._inventory_workflow_movement(hid,
        'workflow:'||op_id::text||':1',item,CASE WHEN item_kind='stock' THEN 'stock' ELSE 'freezer' END,
        abs(new_amount-old_amount),CASE WHEN new_amount>old_amount THEN 'in' ELSE 'out' END,
        CASE WHEN action_name='edit_inventory_item' THEN 'Korrektur' WHEN item_kind='stock' THEN 'Produkt gelöscht' ELSE 'Gericht gelöscht' END));
    END IF;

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


CREATE FUNCTION public.recook_meal(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public._apply_inventory_workflow($1,$2,'recook_meal',$3);
$$;
CREATE FUNCTION public.create_cooked_meal(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public._apply_inventory_workflow($1,$2,'create_cooked_meal',$3);
$$;
CREATE FUNCTION public.edit_inventory_item(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public._apply_inventory_workflow($1,$2,'edit_inventory_item',$3);
$$;
CREATE FUNCTION public.delete_inventory_item(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public._apply_inventory_workflow($1,$2,'delete_inventory_item',$3);
$$;
CREATE FUNCTION public.create_stock(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public._apply_inventory_workflow($1,$2,'create_stock',$3);
$$;
CREATE FUNCTION public.add_catalog_stock(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public._apply_inventory_workflow($1,$2,'add_catalog_stock',$3);
$$;
REVOKE ALL ON FUNCTION public.create_stock(uuid,uuid,jsonb),public.add_catalog_stock(uuid,uuid,jsonb),public.recook_meal(uuid,uuid,jsonb),
  public.create_cooked_meal(uuid,uuid,jsonb),
  public.edit_inventory_item(uuid,uuid,jsonb),
  public.delete_inventory_item(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.create_stock(uuid,uuid,jsonb),public.add_catalog_stock(uuid,uuid,jsonb),public.recook_meal(uuid,uuid,jsonb),
  public.create_cooked_meal(uuid,uuid,jsonb),
  public.edit_inventory_item(uuid,uuid,jsonb),
  public.delete_inventory_item(uuid,uuid,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public._apply_inventory_workflow(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
