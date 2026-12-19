BEGIN;
CREATE FUNCTION public.register_normalized_purchase(p_household_id uuid,p_operation_id uuid,p_purchase jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 actor uuid:=auth.uid();
 contract public.household_storage_contracts%ROWTYPE;
 prior public.inventory_operations%ROWTYPE;
 line jsonb; lines jsonb:='[]'; stock_ids jsonb:='[]';
 subtotal numeric:=0; coupon numeric; total numeric;
 purchase_id text:=p_purchase->>'id';
 retailer text:=p_purchase->>'retailerId';
 purchase_result jsonb; header jsonb; stock_id text;
BEGIN
 IF actor IS NULL OR p_operation_id IS NULL THEN RAISE EXCEPTION 'Authentication and operation ID required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=actor FOR KEY SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO contract FROM public.household_storage_contracts WHERE household_id=p_household_id FOR SHARE;
 IF NOT FOUND OR contract.version<>2 OR contract.writes_paused THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
 PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
 SELECT * INTO prior FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id;
 IF FOUND THEN
   IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM p_purchase OR prior.result IS NULL THEN
     RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
   END IF;
   RETURN prior.result;
 END IF;
 IF jsonb_typeof(p_purchase) IS DISTINCT FROM 'object' OR nullif(btrim(purchase_id),'') IS NULL
 OR jsonb_typeof(p_purchase->'id') IS DISTINCT FROM 'string'
 OR jsonb_typeof(p_purchase->'date') IS DISTINCT FROM 'string'
 OR nullif(btrim(p_purchase->>'date'),'') IS NULL
 OR jsonb_typeof(p_purchase->'store') IS DISTINCT FROM 'string'
 OR p_purchase->>'currency' IS DISTINCT FROM 'EUR'
 OR jsonb_typeof(p_purchase->'totalCents') IS DISTINCT FROM 'number'
 OR jsonb_typeof(p_purchase->'couponCents') IS DISTINCT FROM 'number'
 OR jsonb_typeof(p_purchase->'lines') IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'Invalid purchase header' USING ERRCODE='22023';
 END IF;
 IF jsonb_array_length(p_purchase->'lines') NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Invalid line count' USING ERRCODE='22023'; END IF;
 IF retailer IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.household_items WHERE household_id=p_household_id AND id=retailer AND kind='retailer' AND data->'aliases' ? (p_purchase->>'store')) THEN
   RAISE EXCEPTION 'Unknown retailer or alias' USING ERRCODE='22023';
 END IF;
 IF retailer IS NULL AND lower(btrim(p_purchase->>'store')) NOT IN ('','andere') THEN RAISE EXCEPTION 'Retailer required' USING ERRCODE='22023'; END IF;
 total:=(p_purchase->>'totalCents')::numeric; coupon:=(p_purchase->>'couponCents')::numeric;
 IF total<0 OR coupon<0 OR total<>trunc(total) OR coupon<>trunc(coupon) OR total+coupon>9007199254740991 THEN RAISE EXCEPTION 'Invalid purchase total' USING ERRCODE='22023'; END IF;
 FOR line IN SELECT value FROM jsonb_array_elements(p_purchase->'lines') LOOP
   line:=public._storage_v2_purchase_line(p_household_id,retailer,line);
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(lines) x WHERE x->>'id'=line->>'id') THEN RAISE EXCEPTION 'Duplicate line ID' USING ERRCODE='22023'; END IF;
   subtotal:=subtotal+(line->>'amountCents')::numeric;
   lines:=lines||jsonb_build_array(line);
 END LOOP;
 IF subtotal<>total+coupon THEN RAISE EXCEPTION 'Purchase total mismatch' USING ERRCODE='22023'; END IF;
 INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id) VALUES(p_household_id,pg_current_xact_id());
 INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request) VALUES(p_household_id,p_operation_id,actor,p_purchase);
 FOR line IN SELECT value FROM jsonb_array_elements(lines) LOOP
   stock_id:=public._storage_v2_purchase_stock(p_household_id,line);
   stock_ids:=stock_ids||jsonb_build_array(stock_id);
 END LOOP;
 header:=jsonb_build_object('id',purchase_id,'date',p_purchase->>'date','store',p_purchase->>'store','description',coalesce(p_purchase->>'description',''),'retailerId',retailer,'currency','EUR','totalCents',total,'couponCents',coupon,'lines',lines);
 INSERT INTO public.household_items(household_id,id,kind,data) VALUES(p_household_id,purchase_id,'purchase',header);
 SET CONSTRAINTS ALL IMMEDIATE;

 purchase_result:=jsonb_build_object('purchase',header,'stockIds',stock_ids);
 UPDATE public.inventory_operations SET result=purchase_result WHERE household_id=p_household_id AND operation_id=p_operation_id;
 DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
 RETURN purchase_result;
END;
$$;
REVOKE ALL ON FUNCTION public.register_normalized_purchase(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.register_normalized_purchase(uuid,uuid,jsonb) TO authenticated;
COMMIT;
