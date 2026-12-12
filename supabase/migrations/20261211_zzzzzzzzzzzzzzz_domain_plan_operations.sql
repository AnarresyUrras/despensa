-- DOMAIN-01 (#70): atomic reservation, cancellation and completion for v2 plans.
-- Requires cooked batch operations. No migration or activation of household data.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public._guard_household_domain_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
  target_hid uuid;
  active_version integer;
  migration_owner xid8;
  cooking_owner xid8;
  affected_kind text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.household_id IS DISTINCT FROM OLD.household_id THEN
    RAISE EXCEPTION 'DOMAIN-01: household reassignment is not allowed' USING ERRCODE = '22023';
  END IF;
  IF TG_OP = 'DELETE' THEN
    target_hid := OLD.household_id;
    IF NOT EXISTS (SELECT 1 FROM public.households WHERE id = target_hid) THEN RETURN OLD; END IF;
  ELSE
    target_hid := NEW.household_id;
  END IF;
  SELECT v.domain_version,v.migration_txid,v.cooking_txid INTO active_version,migration_owner,cooking_owner
    FROM public.household_domain_versions v WHERE v.household_id = target_hid FOR SHARE;
  -- Only privileged v2 RPCs can set this transaction-local marker.
  -- Never allow writes to the legacy household_data snapshot or other kinds.
  IF active_version = 2 AND migration_owner IS NULL AND cooking_owner = pg_current_xact_id()
     AND TG_TABLE_NAME = 'household_items' THEN
    IF TG_OP = 'DELETE' THEN affected_kind := OLD.kind; ELSE affected_kind := NEW.kind; END IF;
    IF affected_kind NOT IN ('stock_batch','cooked_batch','cook','log','shopping','plan')
      OR (TG_OP = 'UPDATE' AND NEW.kind IS DISTINCT FROM OLD.kind) THEN
      RAISE EXCEPTION 'DOMAIN-01: incompatible v2 write' USING ERRCODE = '55000';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF NOT FOUND OR active_version IS DISTINCT FROM 1 OR
     (migration_owner IS NOT NULL AND migration_owner IS DISTINCT FROM pg_current_xact_id()) THEN
    RAISE EXCEPTION 'DOMAIN-01: household write requires a compatible domain version' USING ERRCODE = '55000';
  END IF;
  IF TG_TABLE_NAME = 'household_items' AND TG_OP <> 'DELETE' THEN
    IF NEW.kind IN ('product','stock_batch','recipe','cooked_batch') AND migration_owner IS NULL THEN
      RAISE EXCEPTION 'DOMAIN-01: new domain kind requires cutover' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;

CREATE FUNCTION public.apply_batch_plan_operation(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
  actor uuid := auth.uid();
  max_safe constant numeric := 9007199254740991;
  domain_state public.household_domain_versions%ROWTYPE;
  previous public.inventory_operations%ROWTYPE;
  current_plan jsonb;
  plan_row public.household_items%ROWTYPE;
  batch public.household_items%ROWTYPE;
  recipe jsonb;
  request_data jsonb;
  action_name text;
  plan_date date;
  plan_id text;
  recipe_id text;
  expected jsonb;
  allocations jsonb;
  allocation jsonb;
  allocation_id text;
  seen text[];
  reserved jsonb := '{}'::jsonb;
  qty_m numeric;
  qty_s numeric;
  total_qty numeric;
  reserved_m numeric;
  reserved_s numeric;
  next_plan jsonb;
  log_index integer := 0;
  movement_id text;
  records jsonb;
  receipt jsonb;
  today_berlin date := (clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id=p_household_id AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  IF p_operation_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR p_payload->'domainVersion' IS DISTINCT FROM '2'::jsonb
    OR NOT (p_payload ?& ARRAY['domainVersion','action','date','expected'])
    OR jsonb_typeof(p_payload->'date') IS DISTINCT FROM 'string'
    OR (p_payload->>'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR jsonb_typeof(p_payload->'action') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'Invalid plan operation' USING ERRCODE='22023'; END IF;
  action_name := p_payload->>'action'; plan_date := (p_payload->>'date')::date; plan_id := 'plan:'||(p_payload->>'date');
  expected := p_payload->'expected';
  IF jsonb_typeof(expected) NOT IN ('object','null') OR (expected<>'null'::jsonb AND (expected->>'id' IS DISTINCT FROM plan_id OR expected->>'date' IS DISTINCT FROM p_payload->>'date' OR expected->'done' IS DISTINCT FROM 'false'::jsonb)) THEN
    RAISE EXCEPTION 'Invalid expected plan' USING ERRCODE='22023'; END IF;
  IF action_name='save' THEN
    IF NOT (p_payload ?& ARRAY['recipeId','allocations']) OR p_payload-ARRAY['domainVersion','action','date','expected','recipeId','allocations']<>'{}'::jsonb
      OR jsonb_typeof(p_payload->'recipeId') IS DISTINCT FROM 'string' OR btrim(p_payload->>'recipeId')='' OR btrim(p_payload->>'recipeId')<>p_payload->>'recipeId'
      OR jsonb_typeof(p_payload->'allocations') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid reservation payload' USING ERRCODE='22023'; END IF;
  ELSIF action_name IN ('cancel','complete') THEN
    IF expected='null'::jsonb OR p_payload-ARRAY['domainVersion','action','date','expected']<>'{}'::jsonb THEN RAISE EXCEPTION 'Invalid plan payload' USING ERRCODE='22023'; END IF;
  ELSE RAISE EXCEPTION 'Unknown plan operation' USING ERRCODE='22023'; END IF;
  SELECT * INTO domain_state FROM public.household_domain_versions v WHERE v.household_id=p_household_id FOR UPDATE NOWAIT;
  IF NOT FOUND OR domain_state.domain_version<>2 OR domain_state.migration_txid IS NOT NULL OR domain_state.cooking_txid IS NOT NULL THEN RAISE EXCEPTION 'Plan operation requires domain version 2' USING ERRCODE='55000'; END IF;
  request_data := jsonb_build_object('action','apply_batch_plan_operation','payload',p_payload);
  SELECT * INTO previous FROM public.inventory_operations o WHERE o.household_id=p_household_id AND o.operation_id=p_operation_id;
  IF FOUND THEN
    IF previous.actor_id IS DISTINCT FROM actor OR previous.request IS DISTINCT FROM request_data THEN RAISE EXCEPTION 'Operation ID already used with different input' USING ERRCODE='22023'; END IF;
    IF previous.result IS NULL OR previous.result='null'::jsonb THEN RAISE EXCEPTION 'Operation result missing' USING ERRCODE='55000'; END IF;
    RETURN previous.result||'{"replayed":true}'::jsonb;
  END IF;
  IF (action_name='save' AND plan_date<today_berlin) OR (action_name='complete' AND plan_date>=today_berlin) THEN RAISE EXCEPTION 'Plan date incompatible with operation' USING ERRCODE='PT409'; END IF;
  PERFORM 1 FROM public.households h WHERE h.id=p_household_id FOR NO KEY UPDATE NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household not found' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_items i WHERE i.household_id=p_household_id ORDER BY i.id COLLATE "C" FOR UPDATE NOWAIT;
  IF EXISTS (SELECT 1 FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind IN ('stock','meal')) THEN RAISE EXCEPTION 'Mixed legacy and v2 state' USING ERRCODE='55000'; END IF;
  SELECT i.data INTO current_plan FROM public.household_items i WHERE i.household_id=p_household_id AND i.id=plan_id AND i.kind='plan';
  IF coalesce(current_plan,'null'::jsonb) IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Plan changed; review reservation' USING ERRCODE='PT409'; END IF;
  recipe_id := CASE WHEN action_name='save' THEN p_payload->>'recipeId' ELSE current_plan->>'recipeId' END;
  SELECT i.data INTO recipe FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='recipe' AND i.id=recipe_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recipe not found' USING ERRCODE='PT409'; END IF;
  -- Validate all active reservations, including the old plan, before replacing it.
  FOR plan_row IN SELECT * FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='plan' AND i.data->'done' IS DISTINCT FROM 'true'::jsonb ORDER BY i.id LOOP
    IF plan_row.data->'done' IS DISTINCT FROM 'false'::jsonb OR jsonb_typeof(plan_row.data->'allocations') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid active plan' USING ERRCODE='22023'; END IF;
    seen := ARRAY[]::text[]; total_qty := 0;
    FOR allocation IN SELECT value FROM jsonb_array_elements(plan_row.data->'allocations') LOOP
      allocation_id := allocation->>'batchId';
      IF jsonb_typeof(allocation->'batchId') IS DISTINCT FROM 'string' OR allocation_id=ANY(seen) THEN RAISE EXCEPTION 'Invalid allocation identity' USING ERRCODE='22023'; END IF;
      seen := array_append(seen,allocation_id);
      SELECT * INTO batch FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='cooked_batch' AND i.id=allocation_id AND i.data->>'recipeId'=plan_row.data->>'recipeId';
      IF NOT FOUND THEN RAISE EXCEPTION 'Unknown reservation batch' USING ERRCODE='22023'; END IF;
      qty_m := public._inventory_number(allocation->'medium',max_safe,true); qty_s := public._inventory_number(allocation->'small',max_safe,true);
      IF qty_m+qty_s NOT BETWEEN 1 AND max_safe THEN RAISE EXCEPTION 'Invalid allocation quantity' USING ERRCODE='22023'; END IF;
      total_qty := total_qty+qty_m+qty_s;
      reserved_m := coalesce((reserved->allocation_id->>'medium')::numeric,0)+qty_m;
      reserved_s := coalesce((reserved->allocation_id->>'small')::numeric,0)+qty_s;
      IF reserved_m>public._inventory_number(batch.data->'medium',max_safe,true) OR reserved_s>public._inventory_number(batch.data->'small',max_safe,true) THEN RAISE EXCEPTION 'Reservations exceed portions' USING ERRCODE='22023'; END IF;
      reserved := jsonb_set(reserved,ARRAY[allocation_id],jsonb_build_object('medium',reserved_m,'small',reserved_s));
    END LOOP;
    IF total_qty=0 OR total_qty<>public._inventory_number(plan_row.data->'portions',max_safe,true) THEN RAISE EXCEPTION 'Invalid reservation total' USING ERRCODE='22023'; END IF;
  END LOOP;
  -- Editing releases only the old day's allocations in this transaction.
  IF current_plan IS NOT NULL THEN
    FOR allocation IN SELECT value FROM jsonb_array_elements(current_plan->'allocations') LOOP
      allocation_id := allocation->>'batchId';
      reserved := jsonb_set(reserved,ARRAY[allocation_id],jsonb_build_object('medium',(reserved->allocation_id->>'medium')::numeric-(allocation->>'medium')::numeric,'small',(reserved->allocation_id->>'small')::numeric-(allocation->>'small')::numeric));
    END LOOP;
  END IF;
  IF action_name='save' THEN
    allocations := p_payload->'allocations'; total_qty := 0; seen := ARRAY[]::text[];
    FOR allocation IN SELECT value FROM jsonb_array_elements(allocations) LOOP
      IF jsonb_typeof(allocation) IS DISTINCT FROM 'object' OR NOT (allocation ?& ARRAY['batchId','medium','small']) OR allocation-ARRAY['batchId','medium','small']<>'{}'::jsonb THEN RAISE EXCEPTION 'Invalid allocation fields' USING ERRCODE='22023'; END IF;
      allocation_id := allocation->>'batchId';
      IF jsonb_typeof(allocation->'batchId') IS DISTINCT FROM 'string' OR allocation_id=ANY(seen) THEN RAISE EXCEPTION 'Invalid allocation identity' USING ERRCODE='22023'; END IF;
      seen := array_append(seen,allocation_id);
      SELECT * INTO batch FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='cooked_batch' AND i.id=allocation_id AND i.data->>'recipeId'=recipe_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Unknown reservation batch' USING ERRCODE='PT409'; END IF;
      qty_m := public._inventory_number(allocation->'medium',max_safe,true); qty_s := public._inventory_number(allocation->'small',max_safe,true);
      IF qty_m+qty_s NOT BETWEEN 1 AND max_safe THEN RAISE EXCEPTION 'Invalid allocation quantity' USING ERRCODE='22023'; END IF;
      IF qty_m+coalesce((reserved->allocation_id->>'medium')::numeric,0)>public._inventory_number(batch.data->'medium',max_safe,true) OR qty_s+coalesce((reserved->allocation_id->>'small')::numeric,0)>public._inventory_number(batch.data->'small',max_safe,true) THEN RAISE EXCEPTION 'Insufficient unreserved portions' USING ERRCODE='PT409'; END IF;
      total_qty := total_qty+qty_m+qty_s;
    END LOOP;
    IF total_qty NOT BETWEEN 1 AND max_safe THEN RAISE EXCEPTION 'Invalid plan total' USING ERRCODE='22023'; END IF;
    next_plan := coalesce(current_plan,'{}'::jsonb)||jsonb_build_object('id',plan_id,'date',p_payload->>'date','recipeId',recipe_id,'mealName',recipe->>'name','portions',total_qty,'allocations',allocations,'done',false);
    -- Legacy mealId is historical only; do not retain a stale reference on replacement.
    next_plan := next_plan-'mealId'-'completion';
  END IF;
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request) VALUES(p_household_id,p_operation_id,actor,request_data);
  UPDATE public.household_domain_versions SET cooking_txid=pg_current_xact_id() WHERE household_id=p_household_id;
  records := jsonb_build_array(jsonb_build_object('id',plan_id,'kind','plan'));
  IF action_name='save' THEN
    IF current_plan IS NULL THEN INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(p_household_id,plan_id,'plan',next_plan,NULL);
    ELSE UPDATE public.household_items i SET data=next_plan,client=NULL WHERE i.household_id=p_household_id AND i.id=plan_id AND i.kind='plan'; END IF;
  ELSIF action_name='cancel' THEN
    DELETE FROM public.household_items i WHERE i.household_id=p_household_id AND i.id=plan_id AND i.kind='plan';
  ELSE
    FOR allocation IN SELECT value FROM jsonb_array_elements(current_plan->'allocations') LOOP
      allocation_id := allocation->>'batchId'; qty_m := (allocation->>'medium')::numeric; qty_s := (allocation->>'small')::numeric;
      SELECT * INTO STRICT batch FROM public.household_items i WHERE i.household_id=p_household_id AND i.id=allocation_id AND i.kind='cooked_batch';
      UPDATE public.household_items i SET data=batch.data||jsonb_build_object('medium',(batch.data->>'medium')::numeric-qty_m,'small',(batch.data->>'small')::numeric-qty_s),client=NULL WHERE i.household_id=p_household_id AND i.id=allocation_id;
      log_index := log_index+1; movement_id := 'plan-operation:'||p_operation_id::text||':'||log_index;
      INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(p_household_id,movement_id,'log',jsonb_build_object('id',movement_id,'ts',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'by',coalesce(split_part(auth.jwt()->>'email','@',1),''),'count',1,'scope','freezer','type','out','name',recipe->>'name','recipeId',recipe_id,'batchId',allocation_id,'planId',plan_id,'qty',qty_m+qty_s,'medium',qty_m,'small',qty_s,'unit','Portionen','location',batch.data->'location','note','Geplant: '||(p_payload->>'date')),NULL);
      records := records||jsonb_build_array(jsonb_build_object('id',allocation_id,'kind','cooked_batch'),jsonb_build_object('id',movement_id,'kind','log'));
    END LOOP;
    UPDATE public.household_items i SET data=current_plan||jsonb_build_object('done',true,'completion',jsonb_build_object('operationId',p_operation_id,'completedAt',clock_timestamp(),'portions',current_plan->'portions')),client=NULL WHERE i.household_id=p_household_id AND i.id=plan_id AND i.kind='plan';
  END IF;
  receipt := jsonb_build_object('action','apply_batch_plan_operation','domainVersion',2,'replayed',false,'records',records);
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  UPDATE public.household_domain_versions SET cooking_txid=NULL WHERE household_id=p_household_id;
  RETURN receipt;
END;
$function$;
REVOKE ALL ON FUNCTION public.apply_batch_plan_operation(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.apply_batch_plan_operation(uuid,uuid,jsonb) TO authenticated;
COMMIT;
