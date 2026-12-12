-- DOMAIN-01 (#70): atomic purchase and inventory receipt. Requires plan operations.
-- No household migration or activation.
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
    IF affected_kind NOT IN ('stock_batch','cooked_batch','cook','log','shopping','plan','purchase')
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

-- Use the same operation ID for the nested stock receipt and the final purchase.
-- Both ledger writes and all inventory/expense writes share one transaction.
CREATE FUNCTION public.register_batch_purchase(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
  actor uuid := auth.uid();
  max_safe constant numeric := 9007199254740991;
  domain_state public.household_domain_versions%ROWTYPE;
  previous public.inventory_operations%ROWTYPE;
  request_data jsonb;
  product jsonb;
  product_id text;
  qty numeric;
  cents numeric;
  expected_quantity numeric;
  actual_quantity numeric;
  expiry_date jsonb;
  receipt jsonb;
  records jsonb;
  purchase_id text := 'purchase:'||p_operation_id::text;
  bought_id text := 'bought:'||p_operation_id::text;
  target_requirement text;
  check_id text;
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id=p_household_id AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  IF p_operation_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR p_payload->'domainVersion' IS DISTINCT FROM '2'::jsonb
    OR NOT (p_payload ?& ARRAY['domainVersion','productId','quantity','unit','expiry','location','notes','shop','totalCents','requirementQuantity'])
    OR p_payload-ARRAY['domainVersion','productId','quantity','unit','expiry','location','notes','shop','totalCents','requirementQuantity']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'productId') IS DISTINCT FROM 'string'
    OR btrim(p_payload->>'productId')='' OR btrim(p_payload->>'productId')<>p_payload->>'productId'
    OR jsonb_typeof(p_payload->'shop') IS DISTINCT FROM 'string'
    OR btrim(p_payload->>'shop')='' OR btrim(p_payload->>'shop')<>p_payload->>'shop'
    OR jsonb_typeof(p_payload->'unit') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_payload->'notes') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_payload->'location') NOT IN ('string','null')
    OR (p_payload->'location'<>'null'::jsonb AND (btrim(p_payload->>'location')='' OR btrim(p_payload->>'location')<>p_payload->>'location')) THEN
    RAISE EXCEPTION 'Invalid purchase payload' USING ERRCODE='22023';
  END IF;
  qty := public._inventory_number(p_payload->'quantity',max_safe,true);
  cents := public._inventory_number(p_payload->'totalCents',max_safe,true);
  expiry_date := public._domain_migration_optional_date(p_payload->'expiry');
  IF qty=0 OR cents=0 THEN RAISE EXCEPTION 'Invalid purchase quantity or price' USING ERRCODE='22023'; END IF;
  IF p_payload->'requirementQuantity'<>'null'::jsonb THEN
    expected_quantity := public._inventory_number(p_payload->'requirementQuantity',max_safe,true);
    IF expected_quantity=0 OR (expiry_date<>'null'::jsonb AND (expiry_date#>>'{}')::date<as_of) THEN
      RAISE EXCEPTION 'Invalid shopping requirement purchase' USING ERRCODE='22023';
    END IF;
  END IF;
  product_id := p_payload->>'productId';
  target_requirement := 'auto:'||product_id;
  check_id := 'check:'||target_requirement;
  request_data := jsonb_build_object('action','register_batch_purchase','payload',p_payload);
  SELECT * INTO domain_state FROM public.household_domain_versions v WHERE v.household_id=p_household_id FOR UPDATE NOWAIT;
  IF NOT FOUND OR domain_state.domain_version<>2 OR domain_state.migration_txid IS NOT NULL OR domain_state.cooking_txid IS NOT NULL THEN
    RAISE EXCEPTION 'Purchase requires domain version 2' USING ERRCODE='55000';
  END IF;
  SELECT * INTO previous FROM public.inventory_operations o WHERE o.household_id=p_household_id AND o.operation_id=p_operation_id;
  IF FOUND THEN
    IF previous.actor_id IS DISTINCT FROM actor OR previous.request IS DISTINCT FROM request_data THEN
      RAISE EXCEPTION 'Operation ID already used with different input' USING ERRCODE='22023';
    END IF;
    IF previous.result IS NULL OR previous.result='null'::jsonb THEN RAISE EXCEPTION 'Operation result missing' USING ERRCODE='55000'; END IF;
    RETURN previous.result||'{"replayed":true}'::jsonb;
  END IF;
  PERFORM 1 FROM public.households h WHERE h.id=p_household_id FOR NO KEY UPDATE NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household not found' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_items i WHERE i.household_id=p_household_id ORDER BY i.id COLLATE "C" FOR UPDATE NOWAIT;
  SELECT i.data INTO product FROM public.household_items i WHERE i.household_id=p_household_id AND i.id=product_id AND i.kind='product';
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found' USING ERRCODE='PT409'; END IF;
  IF expected_quantity IS NOT NULL THEN
    SELECT r.quantity INTO actual_quantity FROM public._domain_v2_shopping_requirements(p_household_id,as_of) r WHERE r.requirement_id=target_requirement;
    IF actual_quantity IS DISTINCT FROM expected_quantity OR EXISTS (
      SELECT 1 FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='shopping'
        AND i.id='dismiss:'||target_requirement AND i.data->>'dismissalFor'=target_requirement
        AND public._shopping_number(i.data->'dismissedUntil',0)>extract(epoch FROM statement_timestamp())*1000
    ) THEN RAISE EXCEPTION 'Shopping requirement changed; review purchase' USING ERRCODE='PT409'; END IF;
  END IF;
  -- The nested RPC checks compatible units, stock totals, duplicate IDs and all
  -- inventory invariants, and invalidates obsolete shopping decisions.
  receipt := public.apply_stock_batch_operation(p_household_id,p_operation_id,jsonb_build_object(
    'domainVersion',2,'action','receive','productId',product_id,'closed',qty,'opened',0,
    'unit',p_payload->'unit','expiry',expiry_date,'location',p_payload->'location','notes',p_payload->'notes'));
  records := receipt->'records';
  UPDATE public.household_domain_versions SET cooking_txid=pg_current_xact_id() WHERE household_id=p_household_id;
  INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(p_household_id,purchase_id,'purchase',jsonb_build_object(
    'id',purchase_id,'date',as_of::text,'shop',p_payload->>'shop','name',product->>'name',
    'stockProductId',product_id,'batchId','stock-batch:'||p_operation_id::text,'qty',qty,
    'totalCents',cents,'price',cents/100/qty,'usual',0,'saving',0),NULL);
  records := records||jsonb_build_array(jsonb_build_object('id',purchase_id,'kind','purchase'));
  IF expected_quantity IS NOT NULL THEN
    INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(p_household_id,bought_id,'shopping',jsonb_build_object(
      'id',bought_id,'name',product->>'name','productId',product_id,'requirementId',target_requirement,
      'qty',qty,'unit',product->>'unit','auto',true,'done',true,'purchasedAt',clock_timestamp(),'purchaseId',purchase_id),NULL);
    records := records||jsonb_build_array(jsonb_build_object('id',bought_id,'kind','shopping'));
    -- Explicit confirmation consumes the old checkbox even for a partial purchase.
    UPDATE public.household_items i SET data=jsonb_set(i.data,'{invalidated}','true'::jsonb),client=NULL
      WHERE i.household_id=p_household_id AND i.id=check_id AND i.kind='shopping'
        AND i.data->>'checkedFor'=target_requirement AND i.data->'invalidated' IS DISTINCT FROM 'true'::jsonb;
    IF FOUND THEN records := records||jsonb_build_array(jsonb_build_object('id',check_id,'kind','shopping')); END IF;
  END IF;
  SELECT jsonb_agg(r.value ORDER BY (r.value->>'id') COLLATE "C") INTO records FROM (SELECT DISTINCT value FROM jsonb_array_elements(records)) r;
  receipt := jsonb_build_object('action','register_batch_purchase','domainVersion',2,'replayed',false,'records',records);
  UPDATE public.inventory_operations o SET request=request_data,result=receipt WHERE o.household_id=p_household_id AND o.operation_id=p_operation_id;
  UPDATE public.household_domain_versions SET cooking_txid=NULL WHERE household_id=p_household_id;
  RETURN receipt;
END;
$function$;
REVOKE ALL ON FUNCTION public.register_batch_purchase(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.register_batch_purchase(uuid,uuid,jsonb) TO authenticated;
COMMIT;
