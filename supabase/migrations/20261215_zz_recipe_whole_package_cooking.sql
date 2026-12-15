-- RECIPE-03: resolve structured recipe quantities at cooking time.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public._recipe_package_amount(value jsonb, unit_text text, allow_fraction boolean)
RETURNS numeric LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  txt text := btrim(value #>> '{}');
  u text := lower(btrim(unit_text));
  parts text[];
  n numeric;
BEGIN
  IF jsonb_typeof(value) NOT IN ('number','string') OR txt IS NULL OR length(txt)>400 THEN RETURN NULL; END IF;
  IF jsonb_typeof(value)='number' THEN n := txt::numeric;
  ELSIF txt ~ '^[0-9]+([.,][0-9]+)?$' THEN n := replace(txt,',','.')::numeric;
  ELSIF allow_fraction THEN
    parts := regexp_match(txt,'^(?:([0-9]+)[[:space:]]+)?([0-9]+)[[:space:]]*[/⁄][[:space:]]*([0-9]+)$');
    IF parts IS NULL OR parts[3]::numeric=0 THEN RETURN NULL; END IF;
    n := coalesce(parts[1]::numeric,0)+parts[2]::numeric/parts[3]::numeric;
  ELSE RETURN NULL;
  END IF;
  IF u IN ('kg','l') THEN n := n*1000; END IF;
  IF u NOT IN ('g','kg','ml','l','stk','stück') OR n<=0 OR n>9007199254740991 OR
     (u IN ('stk','stück') AND n<>trunc(n)) THEN RETURN NULL; END IF;
  RETURN n;
END;
$$;

CREATE OR REPLACE FUNCTION public._recipe_package_unit(unit_text text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE lower(btrim(unit_text)) WHEN 'kg' THEN 'g' WHEN 'g' THEN 'g'
    WHEN 'l' THEN 'ml' WHEN 'ml' THEN 'ml' WHEN 'stk' THEN 'Stk' WHEN 'stück' THEN 'Stk' END
$$;

CREATE OR REPLACE FUNCTION public._recipe_match_name(value text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT regexp_replace(normalize(lower(btrim(coalesce(value,''))), NFC),'[[:space:]]+',' ','g')
$$;

CREATE OR REPLACE FUNCTION public._recipe_matches_reference(ref jsonb, product jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT NOT (coalesce(ref->>'productEan','')<>'' AND coalesce(product->>'ean','')<>'' AND ref->>'productEan'<>product->>'ean')
    AND NOT (coalesce(ref->>'catalogProductId','')<>'' AND coalesce(product->>'productId','')<>'' AND ref->>'catalogProductId'<>product->>'productId')
    AND coalesce((coalesce(ref->>'productEan','')<>'' AND ref->>'productEan'=product->>'ean')
      OR (coalesce(ref->>'catalogProductId','')<>'' AND ref->>'catalogProductId'=product->>'productId')
      OR ref->>'stockId'=product->>'id',false)
$$;

CREATE OR REPLACE FUNCTION public._recipe_whole_package_plan(hid uuid, meal jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ing jsonb;
  candidate record;
  selected_id text;
  selected_qty numeric;
  matches integer;
  needed numeric;
  size numeric;
  qty numeric;
  closed numeric;
  allocations jsonb := '{}'::jsonb;
  review jsonb := '[]'::jsonb;
  name_key text;
BEGIN
  FOR ing IN SELECT value FROM jsonb_array_elements(meal->'recipeIngredients') LOOP
    name_key := public._recipe_match_name(ing->>'name');
    needed := public._recipe_package_amount(ing->'qty',ing->>'unit',true);
    matches := 0;
    IF needed IS NOT NULL AND name_key<>'' THEN
      FOR candidate IN SELECT i.id,i.data FROM public.household_items i
        WHERE i.household_id=hid AND i.kind='stock' AND (
          (coalesce(ing->>'stockId','')<>'' AND public._recipe_matches_reference(ing,i.data)) OR
          (coalesce(ing->>'stockId','')='' AND public._recipe_match_name(i.data->>'name')=name_key) OR
          EXISTS(SELECT 1 FROM public.household_items m
            CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(m.data->'recipeIngredients')='array' THEN m.data->'recipeIngredients' ELSE '[]'::jsonb END) r
            WHERE m.household_id=hid AND m.kind='meal' AND r->'reuseMapping'='true'::jsonb
              AND coalesce(r->>'stockId','')<>'' AND public._recipe_match_name(r->>'name')=name_key
              AND public._recipe_matches_reference(r,i.data))) LOOP
        size := public._recipe_package_amount(candidate.data->'packSize',candidate.data->>'packUnit',false);
        IF size IS NULL OR public._recipe_package_unit(ing->>'unit') IS DISTINCT FROM public._recipe_package_unit(candidate.data->>'packUnit') THEN CONTINUE; END IF;
        IF jsonb_typeof(candidate.data->'closed') IS DISTINCT FROM 'number' THEN CONTINUE; END IF;
        closed := (candidate.data->>'closed')::numeric;
        IF closed<0 OR closed>9007199254740991 OR closed<>trunc(closed) OR mod(needed,size)<>0 THEN CONTINUE; END IF;
        qty := trunc(needed/size)+coalesce((allocations->>candidate.id)::numeric,0);
        IF qty<=0 OR qty>closed THEN CONTINUE; END IF;
        matches := matches+1;
        selected_id := candidate.id;
        selected_qty := qty;
      END LOOP;
    END IF;
    IF matches=1 THEN
      allocations := allocations || jsonb_build_object(selected_id,selected_qty);
    ELSE
      review := review || jsonb_build_array(ing->>'name');
    END IF;
  END LOOP;
  RETURN jsonb_build_object('allocations',allocations,'review',review);
END;
$$;
REVOKE ALL ON FUNCTION public._recipe_package_amount(jsonb,text,boolean), public._recipe_package_unit(text), public._recipe_match_name(text), public._recipe_matches_reference(jsonb,jsonb), public._recipe_whole_package_plan(uuid,jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Full workflow definition based on the installed post-rebase version.
CREATE OR REPLACE FUNCTION public._apply_inventory_workflow(hid uuid, op_id uuid, action_name text, payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  actor uuid := auth.uid();
  request_data jsonb;
  previous public.inventory_operations%ROWTYPE;
  result_data jsonb;
  records jsonb := '[]'::jsonb;
  used jsonb := '[]'::jsonb;
  recipe_plan jsonb;
  recipe_entry record;
  recipe_review jsonb := '[]'::jsonb;
  missing jsonb := '[]'::jsonb;
  item jsonb;
  original_item jsonb;
  destination jsonb;
  destination_box text;
  destination_name text;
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
  IF op_id IS NULL OR action_name IS NULL OR action_name NOT IN ('complete_cooking','register_purchase','set_shopping_done','recook_meal','create_cooked_meal','edit_inventory_item','delete_inventory_item','create_stock','add_catalog_stock','transfer_meal_portions')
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
  IF action_name<>'transfer_meal_portions' THEN
    PERFORM 1 FROM public.household_items i WHERE i.household_id=hid AND i.kind='stock' ORDER BY i.id FOR UPDATE;
  END IF;

  PERFORM public._prepare_product_consumption_change(hid,action_name,payload);

  IF action_name='transfer_meal_portions' THEN
    target_id := payload->>'id';
    IF btrim(coalesce(target_id,''))='' OR jsonb_typeof(payload->'expectedLocations') IS DISTINCT FROM 'array'
       OR jsonb_typeof(payload->'source') IS DISTINCT FROM 'object'
       OR jsonb_typeof(payload->'destination') IS DISTINCT FROM 'object'
       OR payload - ARRAY['id','expectedLocations','source','destination','medium','small'] <> '{}'::jsonb THEN
      RAISE EXCEPTION 'Invalid portion transfer payload' USING ERRCODE='22023';
    END IF;
    SELECT i.data INTO meal FROM public.household_items i
      WHERE i.household_id=hid AND i.id=target_id AND i.kind='meal' FOR UPDATE NOWAIT;
    IF NOT FOUND THEN RAISE EXCEPTION 'Meal not found' USING ERRCODE='P0002'; END IF;
    IF public._freezer_read_locations(meal) IS DISTINCT FROM payload->'expectedLocations' THEN
      RAISE EXCEPTION 'Portion locations changed; reopen the transfer form' USING ERRCODE='PT409';
    END IF;
    destination := payload->'destination';
    IF jsonb_typeof(destination->'box') IS DISTINCT FROM 'string'
       OR jsonb_typeof(destination->'location') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Invalid destination' USING ERRCODE='22023';
    END IF;
    destination_box := destination->>'box';
    IF destination_box<>'' THEN
      SELECT i.data->>'name' INTO destination_name FROM public.household_items i
        CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN i.kind='freezer_layout' THEN i.data->'compartments' ELSE '[]'::jsonb END) b
        WHERE i.household_id=hid AND i.kind='freezer_layout' AND b->>'id'=destination_box;
      IF NOT FOUND THEN RAISE EXCEPTION 'Destination compartment no longer exists' USING ERRCODE='PT409'; END IF;
      destination := jsonb_build_object('location',destination_name,'box',destination_box);
    END IF;
    medium_added := public._inventory_number(payload->'medium',max_safe,true);
    small_added := public._inventory_number(payload->'small',max_safe,true);
    meal := public._freezer_transfer_locations(meal,payload->'source',destination,medium_added,small_added);
    UPDATE public.household_items i SET data=meal,client=NULL WHERE i.household_id=hid AND i.id=target_id;
    records := jsonb_build_array(jsonb_build_object('id',target_id,'kind','meal'));

  ELSIF action_name IN ('complete_cooking','recook_meal','create_cooked_meal') THEN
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
      IF meal ? 'portionLocations' THEN
        meal := public._freezer_add_locations(meal,medium_added,small_added);
      ELSE
        meal := jsonb_set(jsonb_set(meal,'{portions}',to_jsonb(total+medium_added+small_added)),
          '{small}',to_jsonb(small+small_added));
      END IF;
      UPDATE public.household_items i SET data=meal,client=NULL WHERE i.household_id=hid AND i.id=meal_id;
      log_index := log_index+1;
      records := records || jsonb_build_array(public._inventory_workflow_movement(hid,
        'workflow:'||op_id::text||':'||log_index,meal,'freezer',medium_added+small_added,'in',CASE action_name WHEN 'recook_meal' THEN 'Neu zubereitet' WHEN 'create_cooked_meal' THEN 'Neues Gericht' ELSE 'Gekocht (Wochenrezept)' END));
    END IF;
    records := records || jsonb_build_array(jsonb_build_object('id',meal_id,'kind','meal'));

    IF jsonb_typeof(meal->'recipeIngredients')='array' AND meal->'recipeIngredients'<>'[]'::jsonb THEN
      recipe_plan := public._recipe_whole_package_plan(hid,meal);
      recipe_review := recipe_plan->'review';
      FOR recipe_entry IN SELECT key,value FROM jsonb_each(recipe_plan->'allocations') ORDER BY key LOOP
        stock_id := recipe_entry.key;
        taken := (recipe_entry.value #>> '{}')::numeric;
        SELECT i.data INTO STRICT stock FROM public.household_items i WHERE i.household_id=hid AND i.kind='stock' AND i.id=stock_id FOR UPDATE;
        closed_count := public._inventory_number(stock->'closed',max_safe,true);
        IF taken>closed_count THEN RAISE EXCEPTION 'Stock changed during cooking' USING ERRCODE='PT409'; END IF;
        stock := jsonb_set(stock,'{closed}',to_jsonb(closed_count-taken));
        UPDATE public.household_items i SET data=stock,client=NULL WHERE i.household_id=hid AND i.id=stock_id;
        records := records || jsonb_build_array(jsonb_build_object('id',stock_id,'kind','stock'));
        log_index := log_index+1;
        records := records || jsonb_build_array(public._inventory_workflow_movement(hid,
          'workflow:'||op_id::text||':'||log_index,stock,'stock',taken,'out','Gekocht: '||coalesce(meal->>'name','')));
        used := used || jsonb_build_array(coalesce(stock->>'name','')||' ×'||taken::text);
      END LOOP;
    ELSE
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
        IF taken_open > 0 AND (stock ? 'openedRemaining' OR stock ? 'remainingEstimated') THEN
          stock := stock || jsonb_build_object('openedRemaining',NULL,'remainingEstimated',false);
        END IF;
        UPDATE public.household_items i SET data=stock,client=NULL WHERE i.household_id=hid AND i.id=stock_id;
        records := records || jsonb_build_array(jsonb_build_object('id',stock_id,'kind','stock'));
        log_index := log_index+1;
        records := records || jsonb_build_array(public._inventory_workflow_movement(hid,
          'workflow:'||op_id::text||':'||log_index,stock,'stock',taken,'out','Gekocht: '||coalesce(meal->>'name','')));
        used := used || jsonb_build_array(coalesce(stock->>'name','')||' Ã—'||taken::text);
      END IF;
      IF taken<required THEN missing := missing || jsonb_build_array(jsonb_build_object('name',coalesce(stock->>'name',''),'qty',required-taken)); END IF;
    END LOOP;
    END IF; -- structured versus legacy consumption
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
    stock := public._add_catalog_product_to_stock(hid,product,amount);
    stock_id := stock->>'id';
    purchase_id := 'purchase:'||op_id::text;
    purchase := jsonb_build_object('id',purchase_id,'date',day_text,'shop',shop_name,'name',product->>'name',
      'productId',target_id,'qty',amount,'price',round(price,2),'usual',usual,'saving',greatest(0,(usual-price)*amount));
    INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(hid,purchase_id,'purchase',purchase,NULL);
    records := jsonb_build_array(jsonb_build_object('id',stock_id,'kind','stock'),jsonb_build_object('id',purchase_id,'kind','purchase'),
      public._inventory_workflow_movement(hid,'workflow:'||op_id::text||':1',stock,'stock',amount,'in','Eingekauft bei '||shop_name));

  ELSIF action_name IN ('create_stock','add_catalog_stock') THEN
    IF action_name='create_stock' THEN
      
stock := payload->'stock';

      PERFORM public._validate_stock_package_metadata(stock);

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
      stock := public._add_catalog_product_to_stock(hid,product,amount);
      stock_id := stock->>'id';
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
      permitted_keys := ARRAY['name','location','closed','opened','unit','expiry','min','notes','packSize','packUnit','openedRemaining','remainingEstimated'];
      closed_count := public._inventory_number(item->'closed',max_safe,false);
      opened_count := public._inventory_number(item->'opened',max_safe,false);
      IF closed_count IS DISTINCT FROM public._inventory_number(payload#>'{expected,closed}',max_safe,false)
         OR opened_count IS DISTINCT FROM public._inventory_number(payload#>'{expected,opened}',max_safe,false) THEN
        RAISE EXCEPTION 'Stock changed; reopen the edit form' USING ERRCODE='22023';
      END IF;
      old_amount := closed_count+opened_count;
    ELSE
      permitted_keys := ARRAY['name','date','portions','small','location','box','category','recipeUrl','recipeText','photoPath','pdfPath','ingredients','recipeServings','recipeSteps','recipeIngredients'];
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

        IF item_kind = 'stock'
           AND change_key = ANY(ARRAY[
             'packSize','packUnit','openedRemaining','remainingEstimated'
           ])
           AND current_value IS NULL THEN
          current_value := CASE
            WHEN change_key = 'remainingEstimated'
              THEN 'false'::jsonb
            ELSE 'null'::jsonb
          END;
        END IF;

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
        ELSIF item_kind='meal' AND change_key=ANY(ARRAY['recipeServings','recipeSteps','recipeIngredients']) THEN
          PERFORM public._validate_structured_recipe_details(jsonb_build_object(change_key,payload->'changes'->change_key));
        
ELSIF item_kind = 'stock'
          AND change_key = ANY(ARRAY[
            'packSize','packUnit','openedRemaining','remainingEstimated'
          ]) THEN
          -- Validate the complete merged record below.
          NULL;
        ELSIF jsonb_typeof(payload->'changes'->change_key)
          IS DISTINCT FROM 'string' THEN

          RAISE EXCEPTION 'Invalid inventory edit value' USING ERRCODE='22023';
        END IF;
      END LOOP;
      original_item := item;
      
item := item || (payload->'changes');

      IF item_kind = 'stock' THEN
        PERFORM public._validate_stock_package_metadata(item);
      END IF;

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
      IF item_kind='meal' AND original_item ? 'portionLocations' THEN
        IF public._freezer_location_key(original_item) IS DISTINCT FROM public._freezer_location_key(item) THEN
          RAISE EXCEPTION 'Use the portion transfer workflow to change storage' USING ERRCODE='PT409';
        END IF;
        item := public._freezer_resize_locations(hid,original_item,new_amount-public._inventory_number(coalesce(item->'small','0'::jsonb),max_safe,true),
          public._inventory_number(coalesce(item->'small','0'::jsonb),max_safe,true))
          || ((payload->'changes') - ARRAY['portions','small','location','box']::text[]);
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
        CASE WHEN action_name='edit_inventory_item' THEN 'Korrektur' WHEN item_kind='stock' THEN 'Produkt gelÃ¶scht' ELSE 'Gericht gelÃ¶scht' END));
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
                CASE WHEN desired_done THEN 'in' ELSE 'out' END,CASE WHEN desired_done THEN 'Eingekauft (Einkaufsliste)' ELSE 'Einkauf rÃ¼ckgÃ¤ngig' END));
          END IF;
        END IF;
      END IF;
      UPDATE public.household_items i SET data=jsonb_set(item,'{done}',to_jsonb(desired_done)),client=NULL
        WHERE i.household_id=hid AND i.id=target_id;
    END IF;
    records := records || jsonb_build_array(jsonb_build_object('id',target_id,'kind','shopping'));
  END IF;
  PERFORM public._finish_product_consumption_change(hid,action_name,payload);

  -- Multiple recipe ingredients may refer to the same stock record.
  SELECT coalesce(jsonb_agg(DISTINCT r.value),'[]'::jsonb) INTO records FROM jsonb_array_elements(records) r(value);
  result_data := jsonb_build_object('action',action_name,'records',records,'used',used,'missing',missing,'review',recipe_review,'replayed',false);
  IF payload ? 'consumptionRuleChange' THEN
    result_data := result_data || jsonb_build_object('consumptionRuleApplied',true);
  END IF;
  UPDATE public.inventory_operations o SET result=result_data WHERE o.household_id=hid AND o.operation_id=op_id;
  RETURN result_data;
END;
$function$;
COMMIT;
SELECT 'PASS: RECIPE-03 dynamic whole-package cooking installed' AS result;
