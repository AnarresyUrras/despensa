-- DOMAIN-01 (#70): transactional cooking with independent v2 batches.
-- Requires the cutover and domain-state migrations. No household is migrated.
-- The client remains disabled until its v2 write/read contracts are complete.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, pg_temp;
ALTER TABLE public.household_domain_versions ADD COLUMN cooking_txid xid8;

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
  -- Only the private cooking RPC can set this transaction-local marker.
  -- Never allow writes to the legacy household_data snapshot or other kinds.
  IF active_version = 2 AND migration_owner IS NULL AND cooking_owner = pg_current_xact_id()
     AND TG_TABLE_NAME = 'household_items' THEN
    IF TG_OP = 'DELETE' THEN affected_kind := OLD.kind; ELSE affected_kind := NEW.kind; END IF;
    IF affected_kind NOT IN ('stock_batch','cooked_batch','cook','log','shopping')
      OR (TG_OP = 'UPDATE' AND NEW.kind IS DISTINCT FROM OLD.kind) THEN
      RAISE EXCEPTION 'DOMAIN-01: incompatible cooking write' USING ERRCODE = '55000';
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

CREATE OR REPLACE FUNCTION public._lock_shopping_decision_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  old_hid uuid;
  new_hid uuid;
  target_hid uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN target_hid := OLD.household_id;
  ELSE target_hid := NEW.household_id; END IF;
  IF EXISTS (SELECT 1 FROM public.household_domain_versions v WHERE v.household_id = target_hid
    AND ((v.domain_version = 1 AND v.migration_txid = pg_current_xact_id())
      OR (v.domain_version = 2 AND v.cooking_txid = pg_current_xact_id()))) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP <> 'INSERT' THEN
    IF OLD.kind IN ('stock','meal','cook','shopping') THEN old_hid := OLD.household_id; END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NEW.kind IN ('stock','meal','cook','shopping') THEN new_hid := NEW.household_id; END IF;
  END IF;
  FOR target_hid IN SELECT DISTINCT h FROM unnest(ARRAY[old_hid,new_hid]) AS x(h)
    WHERE h IS NOT NULL ORDER BY h
  LOOP
    PERFORM 1 FROM public.households WHERE id = target_hid FOR NO KEY UPDATE NOWAIT;
  END LOOP;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.kind = 'shopping' AND public._is_automatic_shopping_decision(OLD.data)
      AND OLD.data->'invalidated' = 'true'::jsonb
      AND NEW.data->'invalidated' IS DISTINCT FROM 'true'::jsonb THEN
      IF NEW.kind <> 'shopping' OR NEW.household_id <> OLD.household_id OR NEW.id <> OLD.id
        OR NEW.data->>'id' IS DISTINCT FROM NEW.id
        OR NEW.id IS DISTINCT FROM 'check:' || (NEW.data->>'checkedFor')
        OR NOT public._is_automatic_shopping_decision(NEW.data)
        OR coalesce(NEW.data->>'decisionToken', '') = ''
        OR NEW.data->>'decisionToken' IS NOT DISTINCT FROM OLD.data->>'decisionToken' THEN
        RAISE EXCEPTION 'Shopping decision was invalidated; check again' USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NEW.kind = 'shopping' AND public._is_automatic_shopping_decision(NEW.data)
      AND NEW.id = 'check:' || (NEW.data->>'checkedFor')
      AND NEW.data->'invalidated' IS DISTINCT FROM 'true'::jsonb
      AND NEW.data ? 'decisionToken' THEN
      IF jsonb_typeof(NEW.data->'decisionToken') IS DISTINCT FROM 'string'
        OR btrim(coalesce(NEW.data->>'decisionToken', '')) = ''
        OR NEW.id IS DISTINCT FROM NEW.data->>'id'
        OR NOT public._shopping_decision_valid(NEW.household_id, NEW.data) THEN
        RAISE EXCEPTION 'Shopping requirement changed; check again' USING ERRCODE = '22023';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END
$$;

-- Shared requirement calculation for cooking: product identity, non-expired
-- batch quantities, and remaining scheduled recipes. No derived rows are stored.
CREATE FUNCTION public._domain_v2_shopping_requirements(hid uuid, as_of date)
RETURNS TABLE(requirement_id text, quantity numeric, unit_name text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $function$
  WITH products AS (
    SELECT i.id,i.data FROM public.household_items i WHERE i.household_id=hid AND i.kind='product'
  ), stock_totals AS (
    SELECT i.data->>'productId' AS product_id,
      sum(public._inventory_number(i.data->'closed',9007199254740991,true)
        + public._inventory_number(i.data->'opened',9007199254740991,true)) AS quantity
    FROM public.household_items i WHERE i.household_id=hid AND i.kind='stock_batch'
      AND (public._domain_migration_optional_date(i.data->'expiry') = 'null'::jsonb
        OR nullif(i.data->>'expiry','')::date >= as_of)
    GROUP BY i.data->>'productId'
  ), ingredients AS (
    SELECT ing.value->>'productId' AS product_id,
      public._shopping_name(ing.value->>'name') AS name_key,
      public._inventory_number(ing.value->'qty',9007199254740991,true) AS quantity
    FROM public.household_items c JOIN public.household_items r
      ON r.household_id=c.household_id AND r.kind='recipe' AND r.id=c.data->>'recipeId'
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(nullif(r.data->'ingredients','null'::jsonb),'[]'::jsonb)) ing(value)
    WHERE c.household_id=hid AND c.kind='cook'
  ), by_product AS (
    SELECT product_id,sum(quantity) AS quantity FROM ingredients WHERE product_id IS NOT NULL GROUP BY product_id
  ), requirements AS (
    SELECT 'auto:'||p.id AS rid,greatest(0,coalesce(n.quantity,0)
      + public._inventory_number(coalesce(p.data->'min','0'::jsonb),9007199254740991,true)
      - coalesce(s.quantity,0)) AS qty,p.data->>'unit' AS unit
    FROM products p LEFT JOIN stock_totals s ON s.product_id=p.id LEFT JOIN by_product n ON n.product_id=p.id
    UNION ALL
    SELECT 'rez:'||name_key,sum(quantity),NULL::text FROM ingredients
      WHERE product_id IS NULL AND name_key<>'' GROUP BY name_key
  ) SELECT rid,qty,unit FROM requirements WHERE qty>0;
$function$;

CREATE FUNCTION public._domain_cooking_unit(value text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $function$
  SELECT CASE value WHEN 'paquetes' THEN 'Packungen' WHEN 'latas' THEN 'Dosen'
    WHEN 'tarros' THEN 'Gläser' WHEN 'bolsas' THEN 'Beutel' WHEN 'unidades' THEN 'Stück'
    WHEN 'ud' THEN 'Stück' WHEN 'Stk' THEN 'Stück' WHEN 'cajas' THEN 'Kartons' ELSE value END;
$function$;

CREATE FUNCTION public.complete_batch_cooking(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp SET timezone = 'UTC' AS $function$
DECLARE
  actor uuid := auth.uid();
  max_safe constant numeric := 9007199254740991;
  domain_state public.household_domain_versions%ROWTYPE;
  previous public.inventory_operations%ROWTYPE;
  request_data jsonb;
  recipe jsonb;
  product jsonb;
  ingredient jsonb;
  stock public.household_items%ROWTYPE;
  changed record;
  recipe_id text;
  cook_id text;
  batch_id text := 'cooked-batch:'||p_operation_id::text;
  movement_id text;
  medium_qty numeric;
  small_qty numeric;
  prepared jsonb;
  frozen jsonb;
  location_text text;
  box_text text;
  needed numeric;
  remaining numeric;
  take_open numeric;
  take_closed numeric;
  opened_qty numeric;
  closed_qty numeric;
  unit_text text;
  timestamp_text text;
  actor_name text;
  log_index integer := 0;
  records jsonb := '[]'::jsonb;
  used jsonb := '[]'::jsonb;
  missing jsonb := '[]'::jsonb;
  receipt jsonb;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN
    RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id=p_household_id AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  IF p_operation_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR NOT (p_payload ?& ARRAY['domainVersion','recipeId','cookId','medium','small','preparedOn','frozenOn','location','box'])
    OR p_payload-ARRAY['domainVersion','recipeId','cookId','medium','small','preparedOn','frozenOn','location','box'] <> '{}'::jsonb
    OR p_payload->'domainVersion' IS DISTINCT FROM '2'::jsonb
    OR jsonb_typeof(p_payload->'recipeId') IS DISTINCT FROM 'string'
    OR btrim(p_payload->>'recipeId')='' OR btrim(p_payload->>'recipeId')<>p_payload->>'recipeId'
    OR jsonb_typeof(p_payload->'cookId') NOT IN ('string','null')
    OR (p_payload->>'cookId' IS NOT NULL AND (btrim(p_payload->>'cookId')='' OR btrim(p_payload->>'cookId')<>p_payload->>'cookId'))
    OR jsonb_typeof(p_payload->'location') NOT IN ('string','null')
    OR (coalesce(p_payload->>'location','')<>'' AND btrim(p_payload->>'location')='')
    OR jsonb_typeof(p_payload->'box') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'DOMAIN-01: invalid cooking request' USING ERRCODE='22023';
  END IF;
  recipe_id := p_payload->>'recipeId'; cook_id := p_payload->>'cookId';
  medium_qty := public._inventory_number(p_payload->'medium',max_safe,true);
  small_qty := public._inventory_number(p_payload->'small',max_safe,true);
  prepared := public._domain_migration_optional_date(p_payload->'preparedOn');
  frozen := public._domain_migration_optional_date(p_payload->'frozenOn');
  location_text := nullif(p_payload->>'location',''); box_text := p_payload->>'box';
  IF prepared='null'::jsonb OR (frozen<>'null'::jsonb AND (frozen#>>'{}')::date<(prepared#>>'{}')::date)
    OR medium_qty+small_qty>max_safe THEN
    RAISE EXCEPTION 'DOMAIN-01: invalid cooking dates or portions' USING ERRCODE='22023';
  END IF;
  -- Version marker first, then household and records; all NOWAIT avoids
  -- deadlocks with older callers holding a row or household lock.
  SELECT * INTO domain_state FROM public.household_domain_versions v WHERE v.household_id=p_household_id FOR UPDATE NOWAIT;
  IF NOT FOUND OR domain_state.domain_version<>2 OR domain_state.migration_txid IS NOT NULL OR domain_state.cooking_txid IS NOT NULL THEN
    RAISE EXCEPTION 'DOMAIN-01: cooking requires domain version 2' USING ERRCODE='55000';
  END IF;
  request_data := jsonb_build_object('action','complete_batch_cooking','payload',p_payload);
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
    RAISE EXCEPTION 'DOMAIN-01: mixed legacy and v2 state' USING ERRCODE='55000';
  END IF;
  SELECT i.data INTO recipe FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='recipe' AND i.id=recipe_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recipe not found' USING ERRCODE='PT409'; END IF;
  IF cook_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.household_items i WHERE i.household_id=p_household_id
    AND i.kind='cook' AND i.id=cook_id AND i.data->>'recipeId'=recipe_id) THEN
    RAISE EXCEPTION 'Cooking slot changed' USING ERRCODE='PT409';
  END IF;
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request) VALUES(p_household_id,p_operation_id,actor,request_data);
  UPDATE public.household_domain_versions SET cooking_txid=pg_current_xact_id() WHERE household_id=p_household_id;
  timestamp_text := to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  actor_name := coalesce(split_part(auth.jwt()->>'email','@',1),'');
  FOR ingredient IN SELECT value FROM jsonb_array_elements(coalesce(nullif(recipe->'ingredients','null'::jsonb),'[]'::jsonb)) LOOP
    IF jsonb_typeof(ingredient) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid ingredient' USING ERRCODE='22023'; END IF;
    needed := public._inventory_number(ingredient->'qty',max_safe,true);
    IF needed=0 THEN RAISE EXCEPTION 'Empty ingredient quantity' USING ERRCODE='22023'; END IF;
    IF ingredient->>'productId' IS NULL THEN
      IF jsonb_typeof(ingredient->'name') IS DISTINCT FROM 'string' OR btrim(ingredient->>'name')='' THEN
        RAISE EXCEPTION 'Invalid unlinked ingredient' USING ERRCODE='22023';
      END IF;
      missing := missing||jsonb_build_array(jsonb_build_object('productId',NULL,'name',ingredient->>'name','qty',needed));
      CONTINUE;
    END IF;
    IF jsonb_typeof(ingredient->'productId') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'Invalid ingredient product' USING ERRCODE='22023'; END IF;
    SELECT i.data INTO product FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='product' AND i.id=ingredient->>'productId';
    IF NOT FOUND THEN RAISE EXCEPTION 'Unknown ingredient product' USING ERRCODE='22023'; END IF;
    unit_text := public._domain_cooking_unit(product->>'unit');
    IF unit_text IS NULL OR unit_text NOT IN ('Packungen','Dosen','Gläser','Beutel','Stück','Kartons')
       OR public._domain_cooking_unit(coalesce(ingredient->>'unit',product->>'unit')) IS DISTINCT FROM unit_text THEN
      RAISE EXCEPTION 'Incompatible ingredient unit' USING ERRCODE='22023';
    END IF;
    remaining := needed;
    -- Validate every batch for this product before selecting, including expired ones.
    FOR stock IN SELECT * FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='stock_batch' AND i.data->>'productId'=product->>'id' LOOP
      opened_qty := public._inventory_number(stock.data->'opened',max_safe,true);
      closed_qty := public._inventory_number(stock.data->'closed',max_safe,true);
      IF opened_qty+closed_qty>max_safe THEN RAISE EXCEPTION 'Invalid batch total' USING ERRCODE='22023'; END IF;
      PERFORM public._domain_migration_optional_date(stock.data->'expiry');
    END LOOP;
    FOR stock IN SELECT * FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='stock_batch'
      AND i.data->>'productId'=product->>'id'
      AND (public._domain_migration_optional_date(i.data->'expiry')='null'::jsonb OR nullif(i.data->>'expiry','')::date >= (prepared#>>'{}')::date)
      ORDER BY nullif(i.data->>'expiry','') COLLATE "C" NULLS LAST,i.id COLLATE "C" LOOP
      EXIT WHEN remaining=0;
      opened_qty := (stock.data->>'opened')::numeric; closed_qty := (stock.data->>'closed')::numeric;
      take_open := least(opened_qty,remaining); remaining := remaining-take_open;
      take_closed := least(closed_qty,remaining); remaining := remaining-take_closed;
      IF take_open+take_closed=0 THEN CONTINUE; END IF;
      UPDATE public.household_items SET data=stock.data||jsonb_build_object('opened',opened_qty-take_open,'closed',closed_qty-take_closed),client=NULL
        WHERE household_id=p_household_id AND id=stock.id;
      records := records||jsonb_build_array(jsonb_build_object('id',stock.id,'kind','stock_batch'));
      log_index := log_index+1; movement_id := 'batch-cooking:'||p_operation_id::text||':'||log_index;
      INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(p_household_id,movement_id,'log',jsonb_build_object(
        'id',movement_id,'ts',timestamp_text,'by',actor_name,'count',1,'note','Gekocht: '||(recipe->>'name'),
        'scope','stock','type','out','name',product->>'name','productId',product->>'id','batchId',stock.id,
        'qty',take_open+take_closed,'opened',take_open,'closed',take_closed,'unit',unit_text,'location',stock.data->'location'),NULL);
      records := records||jsonb_build_array(jsonb_build_object('id',movement_id,'kind','log'));
    END LOOP;
    IF needed>remaining THEN used := used||jsonb_build_array((product->>'name')||' ×'||(needed-remaining)::text); END IF;
    IF remaining>0 THEN missing := missing||jsonb_build_array(jsonb_build_object('productId',product->>'id','name',product->>'name','qty',remaining)); END IF;
  END LOOP;
  IF medium_qty+small_qty>0 THEN
    INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(p_household_id,batch_id,'cooked_batch',jsonb_build_object(
      'id',batch_id,'recipeId',recipe_id,'medium',medium_qty,'small',small_qty,'preparedOn',prepared,'frozenOn',frozen,'location',location_text,'box',box_text),NULL);
    records := records||jsonb_build_array(jsonb_build_object('id',batch_id,'kind','cooked_batch'));
    log_index := log_index+1; movement_id := 'batch-cooking:'||p_operation_id::text||':'||log_index;
    INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(p_household_id,movement_id,'log',jsonb_build_object(
      'id',movement_id,'ts',timestamp_text,'by',actor_name,'count',1,'note','Gekocht: '||(recipe->>'name'),
      'scope','freezer','type','in','name',recipe->>'name','recipeId',recipe_id,'batchId',batch_id,
      'qty',medium_qty+small_qty,'medium',medium_qty,'small',small_qty,'unit','Portionen','location',location_text),NULL);
    records := records||jsonb_build_array(jsonb_build_object('id',movement_id,'kind','log'));
  END IF;
  IF cook_id IS NOT NULL THEN
    DELETE FROM public.household_items WHERE household_id=p_household_id AND id=cook_id AND kind='cook';
    records := records||jsonb_build_array(jsonb_build_object('id',cook_id,'kind','cook'));
  END IF;
  -- Recompute automatic decisions from the final v2 inventory. Never rewrite
  -- completed purchases, manual items, or previously invalidated decisions.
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
  IF jsonb_array_length(records)=0 THEN RAISE EXCEPTION 'No cooking changes' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_agg(r.value ORDER BY (r.value->>'id') COLLATE "C"),'[]'::jsonb) INTO records
    FROM (SELECT DISTINCT value FROM jsonb_array_elements(records)) r;
  receipt := jsonb_build_object('action','complete_batch_cooking','domainVersion',2,'replayed',false,'records',records,'used',used,'missing',missing);
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  UPDATE public.household_domain_versions SET cooking_txid=NULL WHERE household_id=p_household_id;
  RETURN receipt;
END;
$function$;
REVOKE ALL ON FUNCTION public._domain_v2_shopping_requirements(uuid,date),public._domain_cooking_unit(text),
  public._guard_household_domain_write(),public._lock_shopping_decision_write(),public.complete_batch_cooking(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.complete_batch_cooking(uuid,uuid,jsonb) TO authenticated;
COMMIT;
