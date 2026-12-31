-- #341: explicitly reviewed historical measurement correction.
-- Audit retains the full original purchase in the existing protected operation log.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION public.correct_normalized_purchase_packages(
  p_household_id uuid,p_operation_id uuid,p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid:=auth.uid();
  action_name constant text:='correct_normalized_purchase_packages';
  max_safe constant numeric:=9007199254740991;
  pid text:=p_payload->>'productId';
  request_data jsonb:=jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
  entry jsonb; change jsonb; old_purchase jsonb; next_purchase jsonb; old_line jsonb;
  purchase_id text; line_id text; line_index bigint; line_count integer:=0;
  purchase_ids text[]:=ARRAY[]::text[]; line_ids text[];
  amount_value numeric; package_count numeric; size_value numeric; old_size numeric;
  records jsonb:='[]'::jsonb; receipt jsonb;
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
  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR NOT p_payload ?& ARRAY['productId','purchases']
    OR p_payload-ARRAY['productId','purchases']<>'{}'::jsonb OR jsonb_typeof(p_payload->'productId') IS DISTINCT FROM 'string'
    OR nullif(btrim(pid),'') IS NULL OR length(pid)>1024 OR octet_length(p_payload::text)>524288
    OR jsonb_typeof(p_payload->'purchases') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid historical correction' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_payload->'purchases') NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid number of purchases' USING ERRCODE='22023';
  END IF;
  SELECT * INTO prior FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;
  PERFORM 1 FROM public.household_items WHERE household_id=p_household_id AND kind='product' AND id=pid FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product unavailable' USING ERRCODE='PT409'; END IF;
  INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  FOR entry IN SELECT value FROM jsonb_array_elements(p_payload->'purchases') LOOP
    purchase_id:=entry->'expected'->>'id';
    IF jsonb_typeof(entry) IS DISTINCT FROM 'object' OR NOT entry ?& ARRAY['expected','changes']
      OR entry-ARRAY['expected','changes']<>'{}'::jsonb OR jsonb_typeof(entry->'expected') IS DISTINCT FROM 'object'
      OR jsonb_typeof(entry->'expected'->'id') IS DISTINCT FROM 'string' OR nullif(btrim(purchase_id),'') IS NULL
      OR length(purchase_id)>1024 OR purchase_id=ANY(purchase_ids) OR jsonb_typeof(entry->'changes') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid or duplicate purchase' USING ERRCODE='22023';
    END IF;
    IF jsonb_array_length(entry->'changes') NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid number of changes' USING ERRCODE='22023'; END IF;
    purchase_ids:=array_append(purchase_ids,purchase_id);
    SELECT data INTO old_purchase FROM public.household_items
      WHERE household_id=p_household_id AND kind='purchase' AND id=purchase_id FOR UPDATE;
    IF old_purchase IS DISTINCT FROM entry->'expected' OR jsonb_typeof(old_purchase->'lines') IS DISTINCT FROM 'array'
      OR old_purchase->>'currency' IS DISTINCT FROM 'EUR' OR old_purchase->>'date' IS NULL
      OR (old_purchase->>'date')::date > (now() AT TIME ZONE 'Europe/Berlin')::date
      OR EXISTS(SELECT 1 FROM public.normalized_expense_voids v WHERE v.household_id=p_household_id AND v.purchase_id=old_purchase->>'id') THEN
      RAISE EXCEPTION 'Purchase changed, is voided, or unavailable' USING ERRCODE='PT409';
    END IF;
    IF jsonb_typeof(old_purchase->'totalCents') IS DISTINCT FROM 'number'
      OR jsonb_typeof(old_purchase->'couponCents') IS DISTINCT FROM 'number'
      OR old_purchase->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      OR jsonb_array_length(old_purchase->'lines') NOT BETWEEN 1 AND 500
      OR EXISTS(SELECT 1 FROM jsonb_array_elements(old_purchase->'lines') item
        WHERE jsonb_typeof(item->'id') IS DISTINCT FROM 'string' OR jsonb_typeof(item->'amountCents') IS DISTINCT FROM 'number')
      OR (SELECT count(DISTINCT item->>'id') FROM jsonb_array_elements(old_purchase->'lines') item)<>jsonb_array_length(old_purchase->'lines')
      OR (SELECT sum((item->>'amountCents')::numeric) FROM jsonb_array_elements(old_purchase->'lines') item)
        IS DISTINCT FROM public._inventory_number(old_purchase->'totalCents',max_safe,true)+public._inventory_number(old_purchase->'couponCents',max_safe,true)
      THEN RAISE EXCEPTION 'Purchase price snapshot does not reconcile' USING ERRCODE='PT409';
    END IF;
    next_purchase:=old_purchase;
    line_ids:=ARRAY[]::text[];
    FOR change IN SELECT value FROM jsonb_array_elements(entry->'changes') LOOP
      line_id:=change->>'id';
      line_count:=line_count+1;
      IF line_count>100 OR jsonb_typeof(change) IS DISTINCT FROM 'object'
        OR NOT change ?& ARRAY['id','packSize','packUnit'] OR change-ARRAY['id','packSize','packUnit']<>'{}'::jsonb
        OR jsonb_typeof(change->'id') IS DISTINCT FROM 'string' OR nullif(btrim(line_id),'') IS NULL
        OR length(line_id)>1024 OR line_id=ANY(line_ids)
        OR jsonb_typeof(change->'packUnit') IS DISTINCT FROM 'string' OR change->>'packUnit' NOT IN ('g','ml','pieces') THEN
        RAISE EXCEPTION 'Invalid or duplicate package change' USING ERRCODE='22023';
      END IF;
      line_ids:=array_append(line_ids,line_id);
      IF (SELECT count(*) FROM jsonb_array_elements(old_purchase->'lines') item WHERE item->>'id'=line_id)<>1 THEN
        RAISE EXCEPTION 'Purchase line unavailable' USING ERRCODE='PT409';
      END IF;
      SELECT value,ordinality-1 INTO old_line,line_index FROM jsonb_array_elements(old_purchase->'lines') WITH ORDINALITY
        WHERE value->>'id'=line_id;
      IF old_line->>'productId' IS DISTINCT FROM pid OR nullif(btrim(old_line->>'locationId'),'') IS NULL
        OR old_line->>'invoiceAdjustment' IS NOT NULL OR old_line->>'packUnit' IS NULL OR old_line->>'packUnit' NOT IN ('g','ml','pieces') THEN
        RAISE EXCEPTION 'Purchase line is not eligible' USING ERRCODE='22023';
      END IF;
      amount_value:=public._inventory_number(old_line->'amountCents',max_safe,true);
      package_count:=public._inventory_number(old_line->'packageCount',max_safe,true);
      old_size:=public._inventory_number(old_line->'packSize',max_safe,old_line->>'packUnit'='pieces');
      size_value:=public._inventory_number(change->'packSize',max_safe,change->>'packUnit'='pieces');
      IF package_count=0 OR old_size<1e-9 OR size_value<1e-9 OR package_count*size_value>max_safe
        OR round(amount_value/(package_count*size_value)*CASE WHEN change->>'packUnit'='pieces' THEN 1 ELSE 1000 END)>max_safe
        OR (old_line->'packSize'=change->'packSize' AND old_line->'packUnit'=change->'packUnit') THEN
        RAISE EXCEPTION 'Invalid or unchanged quantity' USING ERRCODE='22023';
      END IF;
      next_purchase:=jsonb_set(next_purchase,ARRAY['lines',line_index::text],
        old_line||jsonb_build_object('packSize',size_value,'packUnit',change->>'packUnit'));
    END LOOP;
    UPDATE public.household_items SET data=next_purchase,client=NULL
      WHERE household_id=p_household_id AND kind='purchase' AND id=purchase_id;
    records:=records||jsonb_build_array(jsonb_build_object('id',purchase_id,'kind','purchase'));
  END LOOP;
  receipt:=jsonb_build_object('action',action_name,'productId',pid,'records',records,'replayed',false);
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;
REVOKE ALL ON FUNCTION public.correct_normalized_purchase_packages(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.correct_normalized_purchase_packages(uuid,uuid,jsonb) TO authenticated;
COMMIT;
