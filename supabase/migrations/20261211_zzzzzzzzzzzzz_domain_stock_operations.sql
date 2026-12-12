-- DOMAIN-01 (#70): receive, open, consume and move stock batches atomically.
-- Requires domain batch cooking. No household is migrated or data rewritten.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;

-- Reuse the private transaction marker introduced by batch cooking. The
-- existing guard only permits v2 inventory kinds; this RPC writes stock_batch,
-- log and shopping records exclusively. No direct client grants are added.
COMMENT ON COLUMN public.household_domain_versions.cooking_txid IS
  'Private transaction-local authorization for validated v2 inventory RPCs.';

CREATE FUNCTION public.apply_stock_batch_operation(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp SET timezone = 'UTC' AS $function$
DECLARE
  actor uuid := auth.uid();
  max_safe constant numeric := 9007199254740991;
  domain_state public.household_domain_versions%ROWTYPE;
  previous public.inventory_operations%ROWTYPE;
  request_data jsonb;
  product jsonb;
  stock public.household_items%ROWTYPE;
  changed record;
  action_name text;
  product_id text;
  requested_batch text;
  new_batch_id text := 'stock-batch:'||p_operation_id::text;
  movement_prefix text := 'stock-operation:'||p_operation_id::text||':';
  movement_id text;
  quantity_kind text;
  unit_text text;
  location_text text;
  expiry_date jsonb;
  closed_qty numeric;
  opened_qty numeric;
  take_closed numeric;
  take_opened numeric;
  remaining numeric;
  taken numeric;
  product_total numeric := 0;
  new_data jsonb;
  -- Plans are private, built entirely from the locked server state.
  changes jsonb := '[]'::jsonb;
  movements jsonb := '[]'::jsonb;
  entry jsonb;
  log_index integer := 0;
  records jsonb := '[]'::jsonb;
  receipt jsonb;
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id=p_household_id AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  IF p_operation_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR p_payload->'domainVersion' IS DISTINCT FROM '2'::jsonb
    OR jsonb_typeof(p_payload->'productId') IS DISTINCT FROM 'string'
    OR btrim(p_payload->>'productId')='' OR btrim(p_payload->>'productId')<>p_payload->>'productId'
    OR jsonb_typeof(p_payload->'action') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'Invalid stock operation' USING ERRCODE='22023';
  END IF;
  action_name := p_payload->>'action'; product_id := p_payload->>'productId';
  IF action_name='receive' THEN
    IF NOT (p_payload ?& ARRAY['domainVersion','action','productId','closed','opened','unit','expiry','location','notes'])
      OR p_payload-ARRAY['domainVersion','action','productId','closed','opened','unit','expiry','location','notes']<>'{}'::jsonb
      OR jsonb_typeof(p_payload->'unit') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_payload->'notes') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_payload->'location') NOT IN ('string','null')
      OR (coalesce(p_payload->>'location','')<>'' AND btrim(p_payload->>'location')='') THEN
      RAISE EXCEPTION 'Invalid receipt payload' USING ERRCODE='22023';
    END IF;
    expiry_date := public._domain_migration_optional_date(p_payload->'expiry');
  ELSIF action_name IN ('open','consume') THEN
    IF NOT (p_payload ?& ARRAY['domainVersion','action','productId','batchId','quantity','which'])
      OR p_payload-ARRAY['domainVersion','action','productId','batchId','quantity','which']<>'{}'::jsonb
      OR jsonb_typeof(p_payload->'batchId') NOT IN ('string','null')
      OR jsonb_typeof(p_payload->'which') IS DISTINCT FROM 'string'
      OR p_payload->>'which' NOT IN ('closed','opened')
      OR (action_name='open' AND p_payload->>'which'<>'closed') THEN
      RAISE EXCEPTION 'Invalid consumption payload' USING ERRCODE='22023';
    END IF;
    remaining := public._inventory_number(p_payload->'quantity',max_safe,true);
    IF remaining=0 THEN RAISE EXCEPTION 'Empty stock operation' USING ERRCODE='22023'; END IF;
    quantity_kind := p_payload->>'which';
  ELSIF action_name='move' THEN
    IF NOT (p_payload ?& ARRAY['domainVersion','action','productId','batchId','closed','opened','location','expected'])
      OR p_payload-ARRAY['domainVersion','action','productId','batchId','closed','opened','location','expected']<>'{}'::jsonb
      OR jsonb_typeof(p_payload->'batchId') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_payload->'expected') IS DISTINCT FROM 'object'
      OR jsonb_typeof(p_payload->'location') IS DISTINCT FROM 'string'
      OR btrim(p_payload->>'location')='' OR btrim(p_payload->>'location')<>p_payload->>'location' THEN
      RAISE EXCEPTION 'Invalid transfer payload' USING ERRCODE='22023';
    END IF;
  ELSE RAISE EXCEPTION 'Unsupported stock operation' USING ERRCODE='22023'; END IF;
  requested_batch := p_payload->>'batchId';
  IF requested_batch IS NOT NULL AND (btrim(requested_batch)='' OR btrim(requested_batch)<>requested_batch) THEN
    RAISE EXCEPTION 'Invalid batch identity' USING ERRCODE='22023';
  END IF;
  IF action_name IN ('receive','move') THEN
    take_closed := public._inventory_number(p_payload->'closed',max_safe,true);
    take_opened := public._inventory_number(p_payload->'opened',max_safe,true);
    IF take_closed+take_opened NOT BETWEEN 1 AND max_safe THEN
      RAISE EXCEPTION 'Invalid batch quantity' USING ERRCODE='22023';
    END IF;
    location_text := nullif(p_payload->>'location','');
  END IF;

  -- Same ordering as complete_batch_cooking; no lock inversion on retries.
  SELECT * INTO domain_state FROM public.household_domain_versions v WHERE v.household_id=p_household_id FOR UPDATE NOWAIT;
  IF NOT FOUND OR domain_state.domain_version<>2 OR domain_state.migration_txid IS NOT NULL OR domain_state.cooking_txid IS NOT NULL THEN
    RAISE EXCEPTION 'Stock operation requires domain version 2' USING ERRCODE='55000';
  END IF;
  request_data := jsonb_build_object('action','apply_stock_batch_operation','payload',p_payload);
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
  SELECT i.data INTO product FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='product' AND i.id=product_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found' USING ERRCODE='PT409'; END IF;
  unit_text := public._domain_cooking_unit(product->>'unit');
  IF unit_text IS NULL OR unit_text NOT IN ('Packungen','Dosen','Gläser','Beutel','Stück','Kartons')
    OR (action_name='receive' AND public._domain_cooking_unit(p_payload->>'unit') IS DISTINCT FROM unit_text) THEN
    RAISE EXCEPTION 'Incompatible stock unit' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.household_items i WHERE i.household_id=p_household_id
    AND (i.id=new_batch_id OR left(i.id,length(movement_prefix))=movement_prefix)) THEN
    RAISE EXCEPTION 'Stock operation identity collision' USING ERRCODE='22023';
  END IF;
  FOR stock IN SELECT * FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='stock_batch' AND i.data->>'productId'=product_id LOOP
    closed_qty := public._inventory_number(stock.data->'closed',max_safe,true);
    opened_qty := public._inventory_number(stock.data->'opened',max_safe,true);
    IF closed_qty+opened_qty>max_safe OR stock.data->>'id' IS DISTINCT FROM stock.id THEN
      RAISE EXCEPTION 'Invalid stored stock batch' USING ERRCODE='22023';
    END IF;
    product_total := product_total+closed_qty+opened_qty;
    IF product_total>max_safe THEN RAISE EXCEPTION 'Invalid product total' USING ERRCODE='22023'; END IF;
    PERFORM public._domain_migration_optional_date(stock.data->'expiry');
  END LOOP;

  IF action_name='receive' THEN
    IF product_total+take_closed+take_opened>max_safe THEN RAISE EXCEPTION 'Invalid product total' USING ERRCODE='22023'; END IF;
    new_data := jsonb_build_object('id',new_batch_id,'productId',product_id,'closed',take_closed,'opened',take_opened,
      'expiry',expiry_date,'location',location_text,'notes',p_payload->>'notes');
    changes := jsonb_build_array(new_data);
    movements := jsonb_build_array(jsonb_build_object('batchId',new_batch_id,'type','in','qty',take_closed+take_opened,
      'location',location_text,'note','Neue Charge','closed',take_closed,'opened',take_opened));
  ELSIF action_name IN ('open','consume') THEN
    FOR stock IN SELECT * FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='stock_batch'
      AND i.data->>'productId'=product_id AND (requested_batch IS NULL OR i.id=requested_batch)
      AND (public._domain_migration_optional_date(i.data->'expiry')='null'::jsonb OR nullif(i.data->>'expiry','')::date>=as_of)
      ORDER BY nullif(i.data->>'expiry','') COLLATE "C" NULLS LAST,i.id COLLATE "C" LOOP
      EXIT WHEN remaining=0;
      taken := least(remaining,(stock.data->>quantity_kind)::numeric);
      IF taken=0 THEN CONTINUE; END IF;
      new_data := jsonb_set(stock.data,ARRAY[quantity_kind],to_jsonb((stock.data->>quantity_kind)::numeric-taken));
      entry := jsonb_build_object('batchId',stock.id,'qty',taken,'location',stock.data->'location');
      IF action_name='open' THEN
        new_data := jsonb_set(new_data,'{opened}',to_jsonb((stock.data->>'opened')::numeric+taken));
        entry := entry||jsonb_build_object('type','open','note','Packung geöffnet','closedDelta',-taken,'openedDelta',taken);
      ELSE
        entry := entry||jsonb_build_object('type','out','note','Verbraucht',quantity_kind,taken);
      END IF;
      changes := changes||jsonb_build_array(new_data);
      movements := movements||jsonb_build_array(entry);
      remaining := remaining-taken;
    END LOOP;
    IF remaining>0 THEN RAISE EXCEPTION 'Insufficient eligible stock' USING ERRCODE='PT409'; END IF;
  ELSE
    SELECT * INTO stock FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='stock_batch' AND i.id=requested_batch AND i.data->>'productId'=product_id;
    IF NOT FOUND OR stock.data IS DISTINCT FROM p_payload->'expected' THEN
      RAISE EXCEPTION 'Stock batch changed; review transfer' USING ERRCODE='PT409';
    END IF;
    closed_qty := (stock.data->>'closed')::numeric; opened_qty := (stock.data->>'opened')::numeric;
    IF take_closed>closed_qty OR take_opened>opened_qty OR location_text IS NOT DISTINCT FROM stock.data->>'location' THEN
      RAISE EXCEPTION 'Invalid transfer' USING ERRCODE='22023';
    END IF;
    IF take_closed=closed_qty AND take_opened=opened_qty THEN
      new_data := stock.data||jsonb_build_object('location',location_text);
      changes := jsonb_build_array(new_data);
    ELSE
      new_data := stock.data||jsonb_build_object('id',new_batch_id,'parentBatchId',stock.id,'location',location_text,'closed',take_closed,'opened',take_opened);
      changes := jsonb_build_array(stock.data||jsonb_build_object('closed',closed_qty-take_closed,'opened',opened_qty-take_opened),new_data);
    END IF;
    movements := jsonb_build_array(jsonb_build_object('batchId',new_data->>'id','sourceBatchId',stock.id,'sourceLocation',stock.data->'location',
      'type','move','qty',take_closed+take_opened,'location',location_text,'note','Charge verschoben','closed',take_closed,'opened',take_opened));
  END IF;
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request) VALUES(p_household_id,p_operation_id,actor,request_data);
  UPDATE public.household_domain_versions SET cooking_txid=pg_current_xact_id() WHERE household_id=p_household_id;
  FOR entry IN SELECT value FROM jsonb_array_elements(changes) LOOP
    IF entry->>'id'=new_batch_id THEN
      INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(p_household_id,new_batch_id,'stock_batch',entry,NULL);
    ELSE
      UPDATE public.household_items i SET data=entry,client=NULL WHERE i.household_id=p_household_id AND i.id=entry->>'id' AND i.kind='stock_batch';
      IF NOT FOUND THEN RAISE EXCEPTION 'Stock batch changed' USING ERRCODE='PT409'; END IF;
    END IF;
    records := records||jsonb_build_array(jsonb_build_object('id',entry->>'id','kind','stock_batch'));
  END LOOP;
  FOR entry IN SELECT value FROM jsonb_array_elements(movements) LOOP
    log_index := log_index+1; movement_id := movement_prefix||log_index;
    INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(p_household_id,movement_id,'log',entry||jsonb_build_object(
      'id',movement_id,'ts',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'by',coalesce(split_part(auth.jwt()->>'email','@',1),''),'count',1,'scope','stock','name',product->>'name','productId',product_id,'unit',unit_text),NULL);
    records := records||jsonb_build_array(jsonb_build_object('id',movement_id,'kind','log'));
  END LOOP;
  FOR changed IN WITH requirements AS MATERIALIZED (
    SELECT * FROM public._domain_v2_shopping_requirements(p_household_id,(clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date)
  ) UPDATE public.household_items i SET data=jsonb_set(i.data,'{invalidated}','true'::jsonb),client=NULL
    WHERE i.household_id=p_household_id AND i.kind='shopping' AND public._is_automatic_shopping_decision(i.data)
      AND i.data->'invalidated' IS DISTINCT FROM 'true'::jsonb
      AND NOT EXISTS (SELECT 1 FROM requirements r WHERE r.requirement_id=coalesce(i.data->>'checkedFor',i.data->>'id')
        AND public._shopping_number(i.data->'qty',0)>=r.quantity AND i.data->>'unit' IS NOT DISTINCT FROM r.unit_name
        AND NOT EXISTS (SELECT 1 FROM public.household_items d WHERE d.household_id=p_household_id AND d.kind='shopping'
          AND d.id='dismiss:'||r.requirement_id AND d.data->>'dismissalFor'=r.requirement_id
          AND public._shopping_number(d.data->'dismissedUntil',0)>extract(epoch FROM statement_timestamp())*1000))
    RETURNING i.id LOOP
      records := records||jsonb_build_array(jsonb_build_object('id',changed.id,'kind','shopping'));
  END LOOP;
  SELECT jsonb_agg(r.value ORDER BY (r.value->>'id') COLLATE "C") INTO records
    FROM (SELECT DISTINCT value FROM jsonb_array_elements(records)) r;
  receipt := jsonb_build_object('action','apply_stock_batch_operation','domainVersion',2,'replayed',false,'records',records);
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  UPDATE public.household_domain_versions SET cooking_txid=NULL WHERE household_id=p_household_id;
  RETURN receipt;
END;
$function$;
REVOKE ALL ON FUNCTION public.apply_stock_batch_operation(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.apply_stock_batch_operation(uuid,uuid,jsonb) TO authenticated;
COMMIT;
