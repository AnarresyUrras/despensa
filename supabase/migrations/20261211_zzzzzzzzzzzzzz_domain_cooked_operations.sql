-- DOMAIN-01 (#70): atomic consumption and transfer of unreserved cooked portions.
-- Requires the stock operations migration. No data backfill or activation.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;
CREATE FUNCTION public.apply_cooked_batch_operation(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp SET timezone = 'UTC' AS $function$
DECLARE
  actor uuid := auth.uid();
  max_safe constant numeric := 9007199254740991;
  domain_state public.household_domain_versions%ROWTYPE;
  previous public.inventory_operations%ROWTYPE;
  request_data jsonb;
  recipe jsonb;
  batch public.household_items%ROWTYPE;
  planned public.household_items%ROWTYPE;
  action_name text;
  recipe_id text;
  requested_batch text;
  new_batch_id text := 'cooked-batch:'||p_operation_id::text;
  movement_prefix text := 'cooked-operation:'||p_operation_id::text||':';
  movement_id text;
  quantity_kind text;
  location_text text;
  box_text text;
  take_medium numeric;
  take_small numeric;
  remaining numeric;
  taken numeric;
  reserved jsonb := '{}'::jsonb;
  allocation jsonb;
  allocation_id text;
  seen text[];
  plan_total numeric;
  reserved_medium numeric;
  reserved_small numeric;
  medium_qty numeric;
  small_qty numeric;
  new_data jsonb;
  changes jsonb := '[]'::jsonb;
  movements jsonb := '[]'::jsonb;
  entry jsonb;
  log_index integer := 0;
  records jsonb := '[]'::jsonb;
  receipt jsonb;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id=p_household_id AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  IF p_operation_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR p_payload->'domainVersion' IS DISTINCT FROM '2'::jsonb
    OR jsonb_typeof(p_payload->'recipeId') IS DISTINCT FROM 'string'
    OR btrim(p_payload->>'recipeId')='' OR btrim(p_payload->>'recipeId')<>p_payload->>'recipeId'
    OR jsonb_typeof(p_payload->'action') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'Invalid cooked batch operation' USING ERRCODE='22023';
  END IF;
  action_name := p_payload->>'action'; recipe_id := p_payload->>'recipeId';
  IF action_name='consume' THEN
    IF NOT (p_payload ?& ARRAY['domainVersion','action','recipeId','batchId','size','quantity'])
      OR p_payload-ARRAY['domainVersion','action','recipeId','batchId','size','quantity']<>'{}'::jsonb
      OR jsonb_typeof(p_payload->'batchId') NOT IN ('string','null')
      OR jsonb_typeof(p_payload->'size') IS DISTINCT FROM 'string' OR p_payload->>'size' NOT IN ('M','S') THEN
      RAISE EXCEPTION 'Invalid consumption payload' USING ERRCODE='22023';
    END IF;
    remaining := public._inventory_number(p_payload->'quantity',max_safe,true);
    IF remaining=0 THEN RAISE EXCEPTION 'Empty consumption' USING ERRCODE='22023'; END IF;
    quantity_kind := CASE p_payload->>'size' WHEN 'M' THEN 'medium' ELSE 'small' END;
  ELSIF action_name='move' THEN
    IF NOT (p_payload ?& ARRAY['domainVersion','action','recipeId','batchId','medium','small','location','box','expected'])
      OR p_payload-ARRAY['domainVersion','action','recipeId','batchId','medium','small','location','box','expected']<>'{}'::jsonb
      OR jsonb_typeof(p_payload->'batchId') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_payload->'expected') IS DISTINCT FROM 'object'
      OR jsonb_typeof(p_payload->'location') IS DISTINCT FROM 'string'
      OR btrim(p_payload->>'location')='' OR btrim(p_payload->>'location')<>p_payload->>'location'
      OR jsonb_typeof(p_payload->'box') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Invalid transfer payload' USING ERRCODE='22023';
    END IF;
    take_medium := public._inventory_number(p_payload->'medium',max_safe,true);
    take_small := public._inventory_number(p_payload->'small',max_safe,true);
    IF take_medium+take_small NOT BETWEEN 1 AND max_safe THEN RAISE EXCEPTION 'Invalid transfer quantity' USING ERRCODE='22023'; END IF;
    location_text := p_payload->>'location'; box_text := p_payload->>'box';
  ELSE RAISE EXCEPTION 'Unsupported cooked batch operation' USING ERRCODE='22023'; END IF;
  requested_batch := p_payload->>'batchId';
  IF requested_batch IS NOT NULL AND (btrim(requested_batch)='' OR btrim(requested_batch)<>requested_batch) THEN
    RAISE EXCEPTION 'Invalid batch identity' USING ERRCODE='22023';
  END IF;
  -- Same ordering as complete_batch_cooking; no lock inversion on retries.
  SELECT * INTO domain_state FROM public.household_domain_versions v WHERE v.household_id=p_household_id FOR UPDATE NOWAIT;
  IF NOT FOUND OR domain_state.domain_version<>2 OR domain_state.migration_txid IS NOT NULL OR domain_state.cooking_txid IS NOT NULL THEN
    RAISE EXCEPTION 'Cooked operation requires domain version 2' USING ERRCODE='55000';
  END IF;
  request_data := jsonb_build_object('action','apply_cooked_batch_operation','payload',p_payload);
  SELECT * INTO previous FROM public.inventory_operations o WHERE o.household_id=p_household_id AND o.operation_id=p_operation_id;
  IF FOUND THEN
    IF previous.actor_id IS DISTINCT FROM actor OR previous.request IS DISTINCT FROM request_data THEN
      RAISE EXCEPTION 'Operation ID already used with different input' USING ERRCODE='22023';
    END IF;
    IF previous.result IS NULL OR previous.result='null'::jsonb THEN RAISE EXCEPTION 'Operation result missing' USING ERRCODE='55000'; END IF;
    RETURN previous.result || '{"replayed":true}'::jsonb;
  END IF;
  PERFORM 1 FROM public.households h WHERE h.id=p_household_id FOR NO KEY UPDATE NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household not found' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_items i WHERE i.household_id=p_household_id ORDER BY i.id COLLATE "C" FOR UPDATE NOWAIT;
  IF EXISTS (SELECT 1 FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind IN ('stock','meal')) THEN
    RAISE EXCEPTION 'Mixed legacy and v2 state' USING ERRCODE='55000';
  END IF;
  SELECT i.data INTO recipe FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='recipe' AND i.id=recipe_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recipe not found' USING ERRCODE='PT409'; END IF;
  IF EXISTS (SELECT 1 FROM public.household_items i WHERE i.household_id=p_household_id
    AND (i.id=new_batch_id OR left(i.id,length(movement_prefix))=movement_prefix)) THEN
    RAISE EXCEPTION 'Cooked operation identity collision' USING ERRCODE='22023';
  END IF;
  -- All reads and writes share the domain-state and household locks above.
  FOR batch IN SELECT * FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='cooked_batch' AND i.data->>'recipeId'=recipe_id LOOP
    medium_qty := public._inventory_number(batch.data->'medium',max_safe,true);
    small_qty := public._inventory_number(batch.data->'small',max_safe,true);
    IF medium_qty+small_qty>max_safe OR batch.data->>'id' IS DISTINCT FROM batch.id THEN
      RAISE EXCEPTION 'Invalid stored cooked batch' USING ERRCODE='22023';
    END IF;
    PERFORM public._domain_migration_optional_date(batch.data->'preparedOn');
    PERFORM public._domain_migration_optional_date(batch.data->'frozenOn');
  END LOOP;
  FOR planned IN SELECT * FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='plan'
    AND i.data->>'recipeId'=recipe_id AND i.data->'done' IS DISTINCT FROM 'true'::jsonb LOOP
    IF planned.data->'done' IS DISTINCT FROM 'false'::jsonb OR jsonb_typeof(planned.data->'allocations') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid active plan' USING ERRCODE='22023';
    END IF;
    seen := ARRAY[]::text[]; plan_total := 0;
    FOR allocation IN SELECT value FROM jsonb_array_elements(planned.data->'allocations') LOOP
      allocation_id := allocation->>'batchId';
      IF jsonb_typeof(allocation->'batchId') IS DISTINCT FROM 'string' OR allocation_id=ANY(seen) THEN
        RAISE EXCEPTION 'Invalid allocation identity' USING ERRCODE='22023';
      END IF;
      seen := array_append(seen,allocation_id);
      SELECT * INTO batch FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='cooked_batch' AND i.id=allocation_id AND i.data->>'recipeId'=recipe_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Unknown reservation batch' USING ERRCODE='22023'; END IF;
      take_medium := public._inventory_number(allocation->'medium',max_safe,true);
      take_small := public._inventory_number(allocation->'small',max_safe,true);
      IF take_medium+take_small NOT BETWEEN 1 AND max_safe THEN RAISE EXCEPTION 'Invalid allocation quantity' USING ERRCODE='22023'; END IF;
      plan_total := plan_total+take_medium+take_small;
      reserved_medium := coalesce((reserved->allocation_id->>'medium')::numeric,0)+take_medium;
      reserved_small := coalesce((reserved->allocation_id->>'small')::numeric,0)+take_small;
      IF reserved_medium>(batch.data->>'medium')::numeric OR reserved_small>(batch.data->>'small')::numeric THEN
        RAISE EXCEPTION 'Reservations exceed portions' USING ERRCODE='22023';
      END IF;
      reserved := jsonb_set(reserved,ARRAY[allocation_id],jsonb_build_object('medium',reserved_medium,'small',reserved_small));
    END LOOP;
    IF plan_total=0 OR plan_total<>public._inventory_number(planned.data->'portions',max_safe,true) THEN
      RAISE EXCEPTION 'Invalid reservation total' USING ERRCODE='22023';
    END IF;
  END LOOP;
  IF action_name='consume' THEN
    FOR batch IN SELECT * FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='cooked_batch' AND i.data->>'recipeId'=recipe_id
      AND (requested_batch IS NULL OR i.id=requested_batch)
      ORDER BY nullif(i.data->>'preparedOn','') COLLATE "C" NULLS LAST,i.id COLLATE "C" LOOP
      EXIT WHEN remaining=0;
      taken := least(remaining,(batch.data->>quantity_kind)::numeric-coalesce((reserved->batch.id->>quantity_kind)::numeric,0));
      CONTINUE WHEN taken=0;
      remaining := remaining-taken;
      new_data := jsonb_set(batch.data,ARRAY[quantity_kind],to_jsonb((batch.data->>quantity_kind)::numeric-taken));
      changes := changes||jsonb_build_array(new_data);
      movements := movements||jsonb_build_array(jsonb_build_object('batchId',batch.id,'type','out','qty',taken,'location',batch.data->'location','note','Verbraucht',quantity_kind,taken));
    END LOOP;
    IF remaining<>0 THEN RAISE EXCEPTION 'Insufficient unreserved portions' USING ERRCODE='PT409'; END IF;
  ELSE
    -- Restore transfer quantities after validating allocations.
    take_medium := public._inventory_number(p_payload->'medium',max_safe,true);
    take_small := public._inventory_number(p_payload->'small',max_safe,true);
    SELECT * INTO batch FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='cooked_batch' AND i.id=requested_batch AND i.data->>'recipeId'=recipe_id;
    IF NOT FOUND OR batch.data IS DISTINCT FROM p_payload->'expected' THEN RAISE EXCEPTION 'Cooked batch changed; review transfer' USING ERRCODE='PT409'; END IF;
    medium_qty := (batch.data->>'medium')::numeric; small_qty := (batch.data->>'small')::numeric;
    IF take_medium>medium_qty OR take_small>small_qty OR (batch.data->>'location' IS NOT DISTINCT FROM location_text AND coalesce(batch.data->>'box','')=box_text) THEN
      RAISE EXCEPTION 'Invalid transfer' USING ERRCODE='22023';
    END IF;
    IF take_medium=medium_qty AND take_small=small_qty THEN
      new_data := batch.data||jsonb_build_object('location',location_text,'box',box_text);
      changes := jsonb_build_array(new_data);
    ELSE
      IF take_medium>medium_qty-coalesce((reserved->batch.id->>'medium')::numeric,0) OR take_small>small_qty-coalesce((reserved->batch.id->>'small')::numeric,0) THEN
        RAISE EXCEPTION 'Cannot split reserved portions' USING ERRCODE='PT409';
      END IF;
      new_data := batch.data||jsonb_build_object('id',new_batch_id,'parentBatchId',batch.id,'medium',take_medium,'small',take_small,'location',location_text,'box',box_text);
      changes := jsonb_build_array(batch.data||jsonb_build_object('medium',medium_qty-take_medium,'small',small_qty-take_small),new_data);
    END IF;
    movements := jsonb_build_array(jsonb_build_object('batchId',new_data->>'id','sourceBatchId',batch.id,'sourceLocation',batch.data->'location','sourceBox',coalesce(batch.data->>'box',''),'type','move','qty',take_medium+take_small,'location',location_text,'box',box_text,'note','Charge verschoben','medium',take_medium,'small',take_small));
  END IF;
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request) VALUES(p_household_id,p_operation_id,actor,request_data);
  UPDATE public.household_domain_versions SET cooking_txid=pg_current_xact_id() WHERE household_id=p_household_id;
  FOR entry IN SELECT value FROM jsonb_array_elements(changes) LOOP
    IF entry->>'id'=new_batch_id THEN
      INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(p_household_id,new_batch_id,'cooked_batch',entry,NULL);
    ELSE
      UPDATE public.household_items i SET data=entry,client=NULL WHERE i.household_id=p_household_id AND i.id=entry->>'id' AND i.kind='cooked_batch';
      IF NOT FOUND THEN RAISE EXCEPTION 'Cooked batch changed' USING ERRCODE='PT409'; END IF;
    END IF;
    records := records||jsonb_build_array(jsonb_build_object('id',entry->>'id','kind','cooked_batch'));
  END LOOP;
  FOR entry IN SELECT value FROM jsonb_array_elements(movements) LOOP
    log_index := log_index+1; movement_id := movement_prefix||log_index;
    INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(p_household_id,movement_id,'log',entry||jsonb_build_object(
      'id',movement_id,'ts',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'by',coalesce(split_part(auth.jwt()->>'email','@',1),''),'count',1,'scope','freezer','name',recipe->>'name','recipeId',recipe_id,'unit','Portionen'),NULL);
    records := records||jsonb_build_array(jsonb_build_object('id',movement_id,'kind','log'));
  END LOOP;
  SELECT jsonb_agg(r.value ORDER BY (r.value->>'id') COLLATE "C") INTO records
    FROM (SELECT DISTINCT value FROM jsonb_array_elements(records)) r;
  receipt := jsonb_build_object('action','apply_cooked_batch_operation','domainVersion',2,'replayed',false,'records',records);
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  UPDATE public.household_domain_versions SET cooking_txid=NULL WHERE household_id=p_household_id;
  RETURN receipt;
END;
$function$;
REVOKE ALL ON FUNCTION public.apply_cooked_batch_operation(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.apply_cooked_batch_operation(uuid,uuid,jsonb) TO authenticated;
COMMIT;
