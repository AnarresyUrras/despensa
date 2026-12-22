-- Restore the restock action through a normalized outbox workflow without
-- changing legacy callers or creating derived suggestions as physical rows.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public._add_restock_shopping_item(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb, p_normalized_entry boolean
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  actor uuid := auth.uid();
  contract public.household_storage_contracts%ROWTYPE;
  action_name constant text := CASE WHEN p_normalized_entry THEN 'add_normalized_restock_shopping_item'
    ELSE 'add_restock_shopping_item' END;
  owns_marker boolean:=false;
  sid text := p_payload->>'stockId';
  revision_id uuid;
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  previous public.inventory_operations%ROWTYPE;
  rule public.inventory_consumption_rules%ROWTYPE;
  stock jsonb;
  shopping_id text;
  status_name text;
  records jsonb;
  result_data jsonb;
  as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id=p_household_id AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  IF p_operation_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR p_payload - ARRAY['stockId','revision'] <> '{}'::jsonb
    OR jsonb_typeof(p_payload->'stockId') IS DISTINCT FROM 'string' OR btrim(coalesce(sid,''))=''
    OR jsonb_typeof(p_payload->'revision') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'Invalid restock request' USING ERRCODE='22023';
  END IF;
  revision_id := (p_payload->>'revision')::uuid;
  SELECT * INTO contract FROM public.household_storage_contracts WHERE household_id=p_household_id FOR SHARE;
  IF FOUND AND contract.writes_paused THEN RAISE EXCEPTION 'Storage writes paused' USING ERRCODE='PT423'; END IF;
  IF p_normalized_entry AND contract.version IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'Normalized storage unavailable' USING ERRCODE='PT426';
  END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
  IF contract.version=2 AND NOT public._storage_v2_write_authorized(p_household_id) THEN
    INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
    owns_marker:=true;
  END IF;
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data)
    ON CONFLICT ON CONSTRAINT inventory_operations_pkey DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO STRICT previous FROM public.inventory_operations o WHERE o.household_id=p_household_id AND o.operation_id=p_operation_id;
    IF previous.actor_id<>actor OR previous.request IS DISTINCT FROM request_data OR previous.result IS NULL THEN
      RAISE EXCEPTION 'Operation ID already used with different input' USING ERRCODE='22023';
    END IF;
    IF owns_marker THEN
      SET CONSTRAINTS ALL IMMEDIATE;
      DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
    END IF;
    RETURN previous.result || jsonb_build_object('replayed',true);
  END IF;
  PERFORM 1 FROM public.households h WHERE h.id=p_household_id FOR NO KEY UPDATE;
  SELECT i.data INTO stock FROM public.household_items i WHERE i.household_id=p_household_id AND i.id=sid AND i.kind='stock' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock no longer exists' USING ERRCODE='PT409'; END IF;
  stock:=public._storage_v2_consumption_view(p_household_id,stock);
  SELECT * INTO rule FROM public.inventory_consumption_rules r WHERE r.household_id=p_household_id AND r.stock_id=sid FOR UPDATE;
  IF NOT FOUND OR rule.revision IS DISTINCT FROM revision_id
     OR coalesce(public._inventory_restock_reason(rule,stock,as_of),'clear') NOT IN ('threshold','soon') THEN
    RAISE EXCEPTION 'Restock condition changed; review product' USING ERRCODE='PT409';
  END IF;
  records := jsonb_build_array(jsonb_build_object('id',sid,'kind','stock'));
  -- Existing manual or linked entries (including checked but unpurchased linked
  -- entries) take precedence. Never change their quantity or completion status.
  SELECT i.id INTO shopping_id FROM public.household_items i
    WHERE i.household_id=p_household_id AND i.kind='shopping'
      AND i.data->'done'='false'::jsonb AND coalesce(i.data->'auto','false'::jsonb)='false'::jsonb
      AND NOT (i.data ? 'checkedFor' OR i.data ? 'dismissalFor')
      AND (i.data->>'stockId'=sid OR (coalesce(i.data->>'stockId','')=''
        AND (
          (contract.version=2 AND i.data->>'productId'=stock->>'productId') OR
          ((contract.version IS DISTINCT FROM 2 OR coalesce(i.data->>'productId','')='')
            AND public._shopping_name(i.data->>'name')=public._shopping_name(stock->>'name'))
        )
        AND (coalesce(i.data->>'unit','')='' OR i.data->>'unit'=rule.stock_unit
          OR (contract.version=2 AND rule.stock_unit=CASE public._shopping_unit(i.data->>'unit')
            WHEN 'Packungen' THEN 'packages' WHEN 'Dosen' THEN 'cans' WHEN 'Gläser' THEN 'jars'
            WHEN 'Beutel' THEN 'bags' WHEN 'Stück' THEN 'pieces' WHEN 'Kartons' THEN 'cartons' END))))
    ORDER BY i.seq,i.id LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    status_name := 'existing';
    records := records || jsonb_build_array(jsonb_build_object('id',shopping_id,'kind','shopping'));
  ELSIF (CASE WHEN contract.version=2 THEN EXISTS (
      SELECT 1 FROM public._normalized_shopping_suggestions(p_household_id) r WHERE r.requirement_id='auto:'||sid)
    ELSE EXISTS (
      SELECT 1 FROM public._shopping_requirements_for_checks(p_household_id) r WHERE r.requirement_id='auto:'||sid)
    END) THEN
    -- Restore a dismissed derived need rather than writing a duplicate manual row.
    DELETE FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='shopping'
      AND i.id='dismiss:auto:'||sid AND i.data->>'dismissalFor'='auto:'||sid;
    IF FOUND THEN
      status_name := 'restored';
      records := records || jsonb_build_array(jsonb_build_object('id','dismiss:auto:'||sid,'kind','shopping'));
    ELSE status_name := 'existing'; END IF;
  ELSE
    shopping_id := 'restock:'||p_operation_id::text;
    INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES
      (p_household_id,shopping_id,'shopping',jsonb_build_object('id',shopping_id,'name',stock->>'name',
        'stockId',sid,'unit',rule.stock_unit,'qty',rule.quantity,'done',false) ||
        CASE WHEN contract.version=2 THEN jsonb_build_object('productId',stock->>'productId') ELSE '{}'::jsonb END,NULL);
    status_name := 'added';
    records := records || jsonb_build_array(jsonb_build_object('id',shopping_id,'kind','shopping'));
  END IF;
  result_data := jsonb_build_object('action',action_name,'status',status_name,'records',records,
    'used','[]'::jsonb,'missing','[]'::jsonb,'replayed',false);
  UPDATE public.inventory_operations o SET result=result_data WHERE o.household_id=p_household_id AND o.operation_id=p_operation_id;
  IF owns_marker THEN
    SET CONSTRAINTS ALL IMMEDIATE;
    DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  END IF;
  RETURN result_data;
END;
$function$;

REVOKE ALL ON FUNCTION public._add_restock_shopping_item(uuid,uuid,jsonb,boolean)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.add_restock_shopping_item(
  p_household_id uuid,p_operation_id uuid,p_payload jsonb
) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT public._add_restock_shopping_item(p_household_id,p_operation_id,p_payload,false)
$$;
REVOKE ALL ON FUNCTION public.add_restock_shopping_item(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.add_restock_shopping_item(uuid,uuid,jsonb) TO authenticated;

CREATE FUNCTION public.add_normalized_restock_shopping_item(
  p_household_id uuid,p_operation_id uuid,p_payload jsonb
) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT public._add_restock_shopping_item(p_household_id,p_operation_id,p_payload,true)
$$;
REVOKE ALL ON FUNCTION public.add_normalized_restock_shopping_item(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.add_normalized_restock_shopping_item(uuid,uuid,jsonb) TO authenticated;
COMMIT;
