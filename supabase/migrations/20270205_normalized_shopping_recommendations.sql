-- Advisory shopping plans are not stock, expenses, or editable requirements.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE public.normalized_shopping_recommendations (
  household_id uuid NOT NULL,
  shopping_id text NOT NULL,
  data jsonb NOT NULL,
  PRIMARY KEY(household_id,shopping_id),
  FOREIGN KEY(household_id,shopping_id) REFERENCES public.household_items(household_id,id) ON DELETE CASCADE
);
ALTER TABLE public.normalized_shopping_recommendations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.normalized_shopping_recommendations FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.normalized_shopping_recommendations TO authenticated;
CREATE POLICY "read own shopping recommendations" ON public.normalized_shopping_recommendations
  FOR SELECT TO authenticated USING (public.is_household_member(household_id));

CREATE FUNCTION public.set_normalized_shopping_recommendations(
  p_household_id uuid,p_operation_id uuid,p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid:=auth.uid();
  action_name constant text:='set_normalized_shopping_recommendations';
  max_safe constant numeric:=9007199254740991;
  request_data jsonb:=jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
  entry jsonb;
  sid text;
  current_item jsonb;
  old_plan jsonb;
  next_plan jsonb;
  product jsonb;
  observation jsonb;
  purchase jsonb;
  pack_count numeric;
  pack_size numeric;
  required_qty numeric;
  amount_qty numeric;
  excess_qty numeric;
  total_cents numeric;
  source_qty numeric;
  source_amount numeric;
  expected_quantity numeric;
  item_unit text;
  assumed boolean;
  records jsonb:='[]'::jsonb;
  seen text[]:=ARRAY[]::text[];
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
  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR p_payload-ARRAY['entries']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'entries') IS DISTINCT FROM 'array'
    OR octet_length(p_payload::text)>524288 THEN
    RAISE EXCEPTION 'Invalid shopping recommendation request' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_payload->'entries') NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid shopping recommendation count' USING ERRCODE='22023';
  END IF;
  SELECT * INTO prior FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  FOR entry IN SELECT value FROM jsonb_array_elements(p_payload->'entries') LOOP
    sid:=entry->>'id'; next_plan:=entry->'plan';
    IF jsonb_typeof(entry) IS DISTINCT FROM 'object' OR NOT entry ?& ARRAY['id','expected','expectedPlan','plan']
      OR entry-ARRAY['id','expected','expectedPlan','plan']<>'{}'::jsonb
      OR jsonb_typeof(entry->'id') IS DISTINCT FROM 'string' OR btrim(sid)='' OR length(sid)>1024
      OR sid=ANY(seen) OR sid~'^(auto|rez|check|dismiss|bought):' THEN
      RAISE EXCEPTION 'Invalid shopping recommendation identity' USING ERRCODE='22023';
    END IF;
    seen:=array_append(seen,sid);
    SELECT data INTO current_item FROM public.household_items WHERE household_id=p_household_id AND id=sid AND kind='shopping' FOR UPDATE;
    IF current_item IS NULL OR current_item IS DISTINCT FROM entry->'expected'
      OR current_item->'done' IS DISTINCT FROM 'false'::jsonb OR current_item->'auto'='true'::jsonb
      OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=p_household_id AND kind='shopping' AND id='check:'||sid)
      THEN RAISE EXCEPTION 'Shopping item changed' USING ERRCODE='PT409'; END IF;
    SELECT data INTO old_plan FROM public.normalized_shopping_recommendations WHERE household_id=p_household_id AND shopping_id=sid FOR UPDATE;
    IF coalesce(old_plan,'null'::jsonb) IS DISTINCT FROM entry->'expectedPlan' THEN
      RAISE EXCEPTION 'Shopping recommendation changed' USING ERRCODE='PT409';
    END IF;
    IF next_plan='null'::jsonb THEN
      DELETE FROM public.normalized_shopping_recommendations WHERE household_id=p_household_id AND shopping_id=sid;
    ELSE
      IF jsonb_typeof(next_plan) IS DISTINCT FROM 'object'
        OR NOT next_plan ?& ARRAY['shopping','productId','productName','shop','referenceId','purchaseId','observedOn','source','packageSize','unit','packages','amount','excess','required','assumedPackages','estimatedCents']
        OR next_plan-ARRAY['shopping','productId','productName','shop','referenceId','purchaseId','observedOn','source','packageSize','unit','packages','amount','excess','required','assumedPackages','estimatedCents']<>'{}'::jsonb
        OR next_plan->'shopping' IS DISTINCT FROM current_item
        OR jsonb_typeof(next_plan->'shop') IS DISTINCT FROM 'string' OR lower(btrim(next_plan->>'shop')) IN ('','andere') OR length(next_plan->>'shop')>120
        OR next_plan->>'source' NOT IN ('catalog','purchase') OR next_plan->>'unit' NOT IN ('g','ml','pieces')
        OR jsonb_typeof(next_plan->'assumedPackages') IS DISTINCT FROM 'boolean'
        OR next_plan->>'observedOn' IS NULL OR next_plan->>'observedOn' !~ '^\d{4}-\d{2}-\d{2}$' THEN
        RAISE EXCEPTION 'Invalid shopping recommendation details' USING ERRCODE='22023';
      END IF;
      SELECT data INTO product FROM public.household_items WHERE household_id=p_household_id AND kind='product' AND id=next_plan->>'productId';
      IF product IS NULL OR product->>'name' IS DISTINCT FROM next_plan->>'productName'
        OR product->>'packUnit' IS DISTINCT FROM next_plan->>'unit'
        OR (current_item->>'productId' IS NOT NULL AND current_item->>'productId' IS DISTINCT FROM product->>'id')
        OR (current_item->>'productId' IS NULL AND (lower(regexp_replace(btrim(current_item->>'name'),'\s+',' ','g')) IS DISTINCT FROM
          lower(regexp_replace(btrim(product->>'name'),'\s+',' ','g')) OR
          (SELECT count(*) FROM public.household_items WHERE household_id=p_household_id AND kind='product' AND
            lower(regexp_replace(btrim(data->>'name'),'\s+',' ','g'))=lower(regexp_replace(btrim(current_item->>'name'),'\s+',' ','g')))<>1))
        THEN RAISE EXCEPTION 'Shopping product changed or ambiguous' USING ERRCODE='PT409'; END IF;
      pack_count:=public._inventory_number(next_plan->'packages',max_safe,true);
      pack_size:=public._inventory_number(next_plan->'packageSize',max_safe,next_plan->>'unit'='pieces');
      required_qty:=public._inventory_number(next_plan->'required',max_safe,next_plan->>'unit'='pieces');
      amount_qty:=public._inventory_number(next_plan->'amount',max_safe,next_plan->>'unit'='pieces');
      excess_qty:=public._inventory_number(next_plan->'excess',max_safe,next_plan->>'unit'='pieces');
      total_cents:=public._inventory_number(next_plan->'estimatedCents',max_safe,true);
      IF least(pack_count,pack_size,required_qty,amount_qty,total_cents)<=0
        OR amount_qty<required_qty OR abs(amount_qty-pack_count*pack_size)>0.000001
        OR abs(amount_qty-required_qty-excess_qty)>0.000001
        OR (next_plan->>'observedOn')::date > (now() AT TIME ZONE 'Europe/Berlin')::date
        OR (next_plan->>'observedOn')::date < (now() AT TIME ZONE 'Europe/Berlin')::date-30
        THEN RAISE EXCEPTION 'Invalid planned quantity or date' USING ERRCODE='22023'; END IF;
      item_unit:=lower(btrim(coalesce(current_item->>'unit','')));
      assumed:=(next_plan->>'assumedPackages')::boolean;
      expected_quantity:=public._inventory_number(current_item->'qty',max_safe,false);
      IF assumed THEN
        IF current_item->>'stockId' IS NULL AND item_unit NOT IN ('','packages','cans','jars','bags','pieces','cartons','packungen','dosen',
            'gläser','beutel','kartons','paquetes','latas','tarros','bolsas','cajas') THEN
          RAISE EXCEPTION 'Invalid package assumption' USING ERRCODE='PT409';
        END IF;
        expected_quantity:=expected_quantity*public._inventory_number(product->'packSize',max_safe,false);
      ELSE
        IF current_item->>'stockId' IS NOT NULL THEN
          RAISE EXCEPTION 'Stock-linked quantity uses packages' USING ERRCODE='PT409';
        END IF;
        IF item_unit='kg' AND next_plan->>'unit'='g' OR item_unit='l' AND next_plan->>'unit'='ml' THEN
          expected_quantity:=expected_quantity*1000;
        ELSIF NOT ((item_unit=next_plan->>'unit' AND item_unit IN ('g','ml')) OR
          (item_unit IN ('stk','stk.','stück','pieces','piece','unidad','unidades') AND next_plan->>'unit'='pieces')) THEN
          RAISE EXCEPTION 'Incompatible requirement unit' USING ERRCODE='PT409';
        END IF;
      END IF;
      IF abs(required_qty-expected_quantity)>0.000001 OR pack_count<>ceil(required_qty/pack_size) THEN
        RAISE EXCEPTION 'Shopping quantity changed' USING ERRCODE='PT409';
      END IF;
      -- Verify the cited historical observation still exists and is not voided.
      -- Price estimates are never persisted as purchases or current store offers.
      IF next_plan->>'source'='catalog' THEN
        SELECT observed.value INTO observation FROM public.normalized_catalog_offers offer
          CROSS JOIN LATERAL jsonb_array_elements(offer.data->'observations') observed
          WHERE offer.household_id=p_household_id AND offer.product_id=product->>'id'
          AND observed.value->>'id'=next_plan->>'referenceId';
        IF observation IS NULL OR next_plan->'purchaseId'<>'null'::jsonb
          OR observation->>'date' IS DISTINCT FROM next_plan->>'observedOn'
          OR observation->>'shop' IS DISTINCT FROM next_plan->>'shop'
          OR observation->>'unit' IS DISTINCT FROM next_plan->>'unit'
          OR observation->'size' IS DISTINCT FROM next_plan->'packageSize' THEN
          RAISE EXCEPTION 'Price observation changed' USING ERRCODE='PT409';
        END IF;
        source_qty:=1; source_amount:=(observation->>'amountCents')::numeric;
      ELSIF next_plan->>'source'='purchase' THEN
        SELECT data INTO purchase FROM public.household_items WHERE household_id=p_household_id AND kind='purchase'
          AND id=next_plan->>'purchaseId' AND NOT EXISTS(SELECT 1 FROM public.normalized_expense_voids voids
            WHERE voids.household_id=p_household_id AND voids.purchase_id=next_plan->>'purchaseId');
        SELECT value INTO observation FROM jsonb_array_elements(purchase->'lines') WHERE value->>'id'=next_plan->>'referenceId';
        IF observation IS NULL OR purchase->>'date' IS DISTINCT FROM next_plan->>'observedOn'
          OR purchase->>'store' IS DISTINCT FROM next_plan->>'shop'
          OR observation->>'productId' IS DISTINCT FROM product->>'id'
          OR observation->>'packUnit' IS DISTINCT FROM next_plan->>'unit'
          OR observation->'packSize' IS DISTINCT FROM next_plan->'packageSize' THEN
          RAISE EXCEPTION 'Purchase price observation changed' USING ERRCODE='PT409';
        END IF;
        source_qty:=(observation->>'packageCount')::numeric; source_amount:=(observation->>'amountCents')::numeric;
      ELSE
        RAISE EXCEPTION 'Invalid price source' USING ERRCODE='22023';
      END IF;
      IF source_amount<=0 OR source_qty<=0 OR total_cents IS DISTINCT FROM ceil(source_amount*pack_count/source_qty) THEN
        RAISE EXCEPTION 'Price estimate changed' USING ERRCODE='PT409';
      END IF;
      INSERT INTO public.normalized_shopping_recommendations VALUES(p_household_id,sid,next_plan)
        ON CONFLICT(household_id,shopping_id) DO UPDATE SET data=excluded.data;
    END IF;
    records:=records||jsonb_build_array(jsonb_build_object('id',sid,'kind','shopping'));
  END LOOP;
  INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  receipt:=jsonb_build_object('action',action_name,'replayed',false,'recommendationCount',jsonb_array_length(p_payload->'entries'),'records',records);
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;
REVOKE ALL ON FUNCTION public.set_normalized_shopping_recommendations(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.set_normalized_shopping_recommendations(uuid,uuid,jsonb) TO authenticated;
COMMIT;
