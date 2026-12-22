-- Keep the original receipt and optionally reconcile explicitly recounted stock.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE public.normalized_expense_voids (
  household_id uuid NOT NULL,
  purchase_id text NOT NULL,
  voided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(household_id,purchase_id),
  FOREIGN KEY(household_id,purchase_id) REFERENCES public.household_items(household_id,id) ON DELETE CASCADE
);
ALTER TABLE public.normalized_expense_voids ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.normalized_expense_voids FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.normalized_expense_voids TO authenticated;
CREATE POLICY "read own voided expenses" ON public.normalized_expense_voids
  FOR SELECT TO authenticated USING (public.is_household_member(household_id));

CREATE FUNCTION public.void_normalized_expense(p_household_id uuid,p_operation_id uuid,p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'void_normalized_expense';
  pid text := p_payload->>'id';
  expected jsonb := p_payload->'expected';
  adjustments jsonb := p_payload->'stockAdjustments';
  purchase jsonb;
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
  voided timestamptz;
  entry jsonb;
  stock_data jsonb;
  next_closed numeric;
  delta numeric;
  movement_item jsonb;
  ordinal integer := 0;
  seen text[] := ARRAY[]::text[];
  records jsonb := jsonb_build_array(jsonb_build_object('id',pid,'kind','purchase'));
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

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR p_payload-ARRAY['id','expected','stockAdjustments']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'id') IS DISTINCT FROM 'string' OR nullif(btrim(pid),'') IS NULL OR length(pid)>1024
    OR jsonb_typeof(expected) IS DISTINCT FROM 'object' OR expected->>'id' IS DISTINCT FROM pid
    OR jsonb_typeof(adjustments) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid correction request' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(adjustments)>100 THEN
    RAISE EXCEPTION 'Too many stock recounts' USING ERRCODE='22023';
  END IF;
  SELECT * INTO prior FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;
  SELECT data INTO purchase FROM public.household_items WHERE household_id=p_household_id AND id=pid AND kind='purchase' FOR UPDATE;
  IF purchase IS DISTINCT FROM expected OR jsonb_typeof(purchase->'lines') IS DISTINCT FROM 'array'
    OR jsonb_typeof(purchase->'totalCents') IS DISTINCT FROM 'number'
    OR EXISTS(SELECT 1 FROM public.normalized_expense_voids WHERE household_id=p_household_id AND purchase_id=pid) THEN
    RAISE EXCEPTION 'Purchase changed, is already voided, or is not supported' USING ERRCODE='PT409';
  END IF;
  INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  FOR entry IN SELECT value FROM jsonb_array_elements(adjustments) LOOP
    IF jsonb_typeof(entry) IS DISTINCT FROM 'object' OR entry-ARRAY['expected','closed']<>'{}'::jsonb
      OR jsonb_typeof(entry->'expected') IS DISTINCT FROM 'object'
      OR jsonb_typeof(entry->'expected'->'id') IS DISTINCT FROM 'string'
      OR jsonb_typeof(entry->'closed') IS DISTINCT FROM 'number'
      OR entry->'expected'->>'id'=ANY(seen) THEN
      RAISE EXCEPTION 'Invalid or duplicate stock recount' USING ERRCODE='22023';
    END IF;
    seen := array_append(seen,entry->'expected'->>'id');
    SELECT data INTO stock_data FROM public.household_items WHERE household_id=p_household_id
      AND id=entry->'expected'->>'id' AND kind='stock' FOR UPDATE;
    IF stock_data IS DISTINCT FROM entry->'expected' OR NOT EXISTS(
      SELECT 1 FROM jsonb_array_elements(purchase->'lines') line
      WHERE line->>'productId'=stock_data->>'productId' AND line->>'locationId'=stock_data->>'locationId'
    ) OR (SELECT count(*) FROM public.household_items WHERE household_id=p_household_id AND kind='stock'
      AND data->>'productId'=stock_data->>'productId' AND data->>'locationId'=stock_data->>'locationId')<>1 THEN
      RAISE EXCEPTION 'Stock changed or does not identify a single purchase placement' USING ERRCODE='PT409';
    END IF;
    next_closed := public._inventory_number(entry->'closed',9007199254740991,true);
    delta := next_closed-public._inventory_number(stock_data->'closed',9007199254740991,true);
    IF delta=0 OR next_closed+public._inventory_number(stock_data->'opened',9007199254740991,true)>9007199254740991 THEN
      RAISE EXCEPTION 'Invalid new closed count' USING ERRCODE='22023';
    END IF;
    SELECT jsonb_build_object('name',p.data->>'name',
      'unit',CASE p.data->>'stockUnit'
        WHEN 'packages' THEN 'Packungen' WHEN 'cans' THEN 'Dosen'
        WHEN 'jars' THEN 'Gläser' WHEN 'bags' THEN 'Beutel'
        WHEN 'pieces' THEN 'Stück' WHEN 'cartons' THEN 'Kartons' END,
      'location',coalesce(l.data->>'customName',CASE l.data->>'type'
        WHEN 'cabinet' THEN 'Schrank '||(l.data->>'number')
        WHEN 'refrigerator' THEN 'Kühlschrank' ELSE l.data->>'type' END))
    INTO STRICT movement_item FROM public.household_items p, public.household_items l
    WHERE p.household_id=p_household_id AND p.kind='product' AND p.id=stock_data->>'productId'
      AND l.household_id=p_household_id AND l.kind='location' AND l.id=stock_data->>'locationId';
    UPDATE public.household_items SET data=jsonb_set(data,'{closed}',to_jsonb(next_closed)),client=NULL
      WHERE household_id=p_household_id AND id=stock_data->>'id' AND kind='stock';
    ordinal := ordinal+1;
    records := records||jsonb_build_array(
      jsonb_build_object('id',stock_data->>'id','kind','stock'),
      public._inventory_workflow_movement(p_household_id,'expense-void:'||p_operation_id||':'||ordinal,
        movement_item,'stock',abs(delta),CASE WHEN delta<0 THEN 'out' ELSE 'in' END,'Einkaufskorrektur'));
  END LOOP;
  INSERT INTO public.normalized_expense_voids(household_id,purchase_id) VALUES(p_household_id,pid)
    RETURNING voided_at INTO STRICT voided;
  receipt := jsonb_build_object('action',action_name,'replayed',false,'purchaseId',pid,'voidedAt',voided,'records',records);
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.void_normalized_expense(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.void_normalized_expense(uuid,uuid,jsonb) TO authenticated;

-- Do not use corrected receipts as new price observations.
CREATE OR REPLACE FUNCTION public._storage_v2_purchase_reference(
  p_household_id uuid, p_product_id text, p_retailer_id text,
  p_pack_unit text, p_quantity numeric
) RETURNS bigint LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  reference numeric;
BEGIN
  IF p_quantity IS NULL OR p_quantity <= 0 OR p_quantity > 9007199254740991
    OR p_pack_unit IS NULL OR p_pack_unit NOT IN ('g','ml','pieces') THEN
    RAISE EXCEPTION 'Invalid purchase quantity or unit' USING ERRCODE = '22023';
  END IF;
  WITH observations AS (
    SELECT i.data->>'retailerId' AS retailer_id,
      (l->>'amountCents')::numeric AS amount,
      (l->>'packageCount')::numeric * (l->>'packSize')::numeric AS quantity
    FROM public.household_items i
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(i.data->'lines')='array'
        THEN i.data->'lines' ELSE '[]'::jsonb END
    ) l
    WHERE i.household_id=p_household_id AND i.kind='purchase'
      AND NOT EXISTS(SELECT 1 FROM public.normalized_expense_voids v
        WHERE v.household_id=i.household_id AND v.purchase_id=i.id)
      AND l->>'productId'=p_product_id AND l->>'packUnit'=p_pack_unit
      AND l->'onOffer'='false'::jsonb
  ), eligible AS (
    SELECT * FROM observations WHERE amount>=0 AND quantity>0
  ), selected AS (
    SELECT * FROM eligible e WHERE
      (p_retailer_id IS NOT NULL AND e.retailer_id=p_retailer_id)
      OR NOT EXISTS (SELECT 1 FROM eligible x
        WHERE p_retailer_id IS NOT NULL AND x.retailer_id=p_retailer_id)
  )
  SELECT round(sum(amount)/nullif(sum(quantity),0)*p_quantity)
    INTO reference FROM selected;
  IF reference > 9007199254740991 THEN
    RAISE EXCEPTION 'Purchase reference exceeds safe cents range' USING ERRCODE='22023';
  END IF;
  RETURN reference::bigint;
END;
$$;
REVOKE ALL ON FUNCTION public._storage_v2_purchase_reference(uuid,text,text,text,numeric)
  FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
