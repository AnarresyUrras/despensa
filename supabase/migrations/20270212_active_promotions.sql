-- Active promotions are explicit user observations, never purchase records.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.active_promotions (
  household_id uuid NOT NULL,
  id uuid NOT NULL,
  product_id text NOT NULL,
  revision integer NOT NULL CHECK (revision>0),
  data jsonb NOT NULL,
  PRIMARY KEY(household_id,id),
  FOREIGN KEY(household_id,product_id) REFERENCES public.household_items(household_id,id) ON DELETE CASCADE
);
CREATE INDEX active_promotions_product_idx ON public.active_promotions(household_id,product_id);
ALTER TABLE public.active_promotions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.active_promotions FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.active_promotions TO authenticated;
CREATE POLICY "read own promotions" ON public.active_promotions FOR SELECT TO authenticated
 USING (public.is_household_member(household_id));

CREATE FUNCTION public.save_active_promotion(p_household_id uuid,p_id uuid,p_expected_revision integer,p_data jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  old_revision integer;
  old_data jsonb;
  product jsonb;
  observed date;
  starts date;
  ends date;
  size_value numeric;
  price_value numeric;
BEGIN
  IF auth.uid() IS NULL OR p_id IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=auth.uid() FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
  IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR NOT p_data ?& ARRAY['productId','shop','date','amountCents','size','unit','validFrom','validUntil','source','active']
    OR p_data-ARRAY['productId','shop','date','amountCents','size','unit','validFrom','validUntil','source','active']<>'{}'::jsonb
    OR jsonb_typeof(p_data->'productId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_data->'shop') IS DISTINCT FROM 'string' OR length(btrim(p_data->>'shop')) NOT BETWEEN 1 AND 120 OR lower(btrim(p_data->>'shop'))='andere'
    OR jsonb_typeof(p_data->'source') IS DISTINCT FROM 'string' OR length(btrim(p_data->>'source')) NOT BETWEEN 1 AND 300
    OR p_data->>'shop' ~ '[[:cntrl:]]' OR p_data->>'source' ~ '[[:cntrl:]]'
    OR p_data->>'shop' IS DISTINCT FROM btrim(p_data->>'shop',U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
    OR p_data->>'source' IS DISTINCT FROM btrim(p_data->>'source',U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
    OR jsonb_typeof(p_data->'unit') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_data->'date') IS DISTINCT FROM 'string' OR jsonb_typeof(p_data->'validFrom') IS DISTINCT FROM 'string' OR jsonb_typeof(p_data->'validUntil') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_data->'size') IS DISTINCT FROM 'number' OR jsonb_typeof(p_data->'amountCents') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_data->'active') IS DISTINCT FROM 'boolean'
    OR p_data->>'unit' IS NULL OR p_data->>'unit' NOT IN ('g','ml','pieces')
    OR coalesce(p_data->>'date','') !~ '^[1-9]\d{3}-\d{2}-\d{2}$'
    OR coalesce(p_data->>'validFrom','') !~ '^[1-9]\d{3}-\d{2}-\d{2}$'
    OR coalesce(p_data->>'validUntil','') !~ '^[1-9]\d{3}-\d{2}-\d{2}$'
  THEN RAISE EXCEPTION 'Invalid promotion' USING ERRCODE='22023'; END IF;
  observed:=(p_data->>'date')::date; starts:=(p_data->>'validFrom')::date; ends:=(p_data->>'validUntil')::date;
  IF starts>ends OR observed>ends OR observed>(now() AT TIME ZONE 'Europe/Berlin')::date THEN
    RAISE EXCEPTION 'Invalid promotion dates' USING ERRCODE='22023'; END IF;
  size_value:=public._inventory_number(p_data->'size',1000000000,p_data->>'unit'='pieces');
  price_value:=public._inventory_number(p_data->'amountCents',999999999,true);
  IF size_value<0.000001 OR price_value<=0 THEN RAISE EXCEPTION 'Invalid promotion quantity' USING ERRCODE='22023'; END IF;
  SELECT data INTO product FROM public.household_items WHERE household_id=p_household_id AND kind='product' AND id=p_data->>'productId' FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown product' USING ERRCODE='PT409'; END IF;
  SELECT revision,data INTO old_revision,old_data FROM public.active_promotions WHERE household_id=p_household_id AND id=p_id;
  IF p_expected_revision>=0 AND old_revision=p_expected_revision+1 AND old_data IS NOT DISTINCT FROM p_data THEN RETURN old_revision; END IF;
  IF p_expected_revision IS DISTINCT FROM coalesce(old_revision,0) THEN
    RAISE EXCEPTION 'Promotion changed' USING ERRCODE='PT409'; END IF;
  INSERT INTO public.active_promotions VALUES(p_household_id,p_id,p_data->>'productId',coalesce(old_revision,0)+1,p_data)
  ON CONFLICT(household_id,id) DO UPDATE SET data=excluded.data,revision=excluded.revision,product_id=excluded.product_id;
  RETURN coalesce(old_revision,0)+1;
END $$;

-- Add only an unfulfilled, unique-name manual requirement. Retailer is a
-- note, not a fabricated purchase or a reservation. The household lock
-- serializes competing adds and all normal inventory RPC writes.
CREATE FUNCTION public.add_promotion_to_shopping(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  promo public.active_promotions%ROWTYPE;
  product jsonb;
  normalized_name text;
  sid text:='offer-shopping:'||p_operation_id;
  action_name constant text:='add_promotion_to_shopping';
  prior public.inventory_operations%ROWTYPE;
  request_data jsonb:=jsonb_build_object('action',action_name,'payload',p_payload);
  receipt jsonb;
  p_id uuid;
  p_expected_revision integer;
  p_packages integer;
  today date:=(now() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF auth.uid() IS NULL OR p_operation_id IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_members WHERE household_id=p_household_id AND user_id=auth.uid() FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_storage_contracts WHERE household_id=p_household_id AND version=2 AND NOT writes_paused FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Storage unavailable' USING ERRCODE='PT426'; END IF;
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR NOT p_payload ?& ARRAY['id','revision','packages']
    OR p_payload-ARRAY['id','revision','packages']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'id') IS DISTINCT FROM 'string'
    OR p_payload->>'id' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR jsonb_typeof(p_payload->'revision') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_payload->'packages') IS DISTINCT FROM 'number'
  THEN RAISE EXCEPTION 'Invalid shopping promotion' USING ERRCODE='22023'; END IF;
  p_id:=(p_payload->>'id')::uuid;
  p_expected_revision:=public._inventory_number(p_payload->'revision',2147483647,true);
  p_packages:=public._inventory_number(p_payload->'packages',1000,true);
  SELECT * INTO prior FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM auth.uid() OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023'; END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;
  SELECT * INTO promo FROM public.active_promotions WHERE household_id=p_household_id AND id=p_id;
  IF NOT FOUND OR promo.revision IS DISTINCT FROM p_expected_revision OR promo.data->'active'<>'true'::jsonb
    OR today NOT BETWEEN (promo.data->>'validFrom')::date AND (promo.data->>'validUntil')::date
    OR (promo.data->>'date')::date>today OR p_packages IS NULL OR p_packages NOT BETWEEN 1 AND 1000
  THEN RAISE EXCEPTION 'Promotion unavailable' USING ERRCODE='PT409'; END IF;
  SELECT data INTO product FROM public.household_items WHERE household_id=p_household_id AND kind='product' AND id=promo.product_id;
  IF NOT FOUND OR product->>'packUnit' IS DISTINCT FROM promo.data->>'unit' OR product->>'packSize' IS NULL
  THEN RAISE EXCEPTION 'Product changed' USING ERRCODE='PT409'; END IF;
  normalized_name:=lower(regexp_replace(btrim(normalize(product->>'name',NFC)),'\s+',' ','g'));
  IF (SELECT count(*) FROM public.household_items WHERE household_id=p_household_id AND kind='product'
    AND lower(regexp_replace(btrim(normalize(data->>'name',NFC)),'\s+',' ','g'))=normalized_name)<>1
    OR EXISTS(SELECT 1 FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='shopping'
      AND (i.data->'done'='false'::jsonb OR i.id~'^(manual-shopping|offer-shopping):')
      AND (i.data->>'productId'=promo.product_id OR
      lower(regexp_replace(btrim(normalize(i.data->>'name',NFC)),'\s+',' ','g'))=normalized_name OR EXISTS(
        SELECT 1 FROM public.household_items s WHERE s.household_id=p_household_id AND s.kind='stock'
        AND s.id=i.data->>'stockId' AND s.data->>'productId'=promo.product_id)))
    OR EXISTS(SELECT 1 FROM public._shopping_requirements_for_checks(p_household_id) req
      WHERE req.requirement_id='rez:'||public._shopping_name(product->>'name')
        OR EXISTS(SELECT 1 FROM public.household_items st WHERE st.household_id=p_household_id AND st.kind='stock'
          AND st.data->>'productId'=promo.product_id AND req.requirement_id='auto:'||st.id))
  THEN RAISE EXCEPTION 'Already listed or ambiguous product' USING ERRCODE='PT409'; END IF;
  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id) VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request) VALUES(p_household_id,p_operation_id,auth.uid(),request_data);
  INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(p_household_id,sid,'shopping',
    jsonb_build_object('id',sid,'name',product->>'name','qty',p_packages*(promo.data->>'size')::numeric,
      'unit',CASE WHEN promo.data->>'unit'='pieces' THEN 'Stk' ELSE promo.data->>'unit' END,
      'note',promo.data->>'shop','done',false),NULL);
  SET CONSTRAINTS ALL IMMEDIATE;
  receipt:=jsonb_build_object('action',action_name,'replayed',false,'shoppingId',sid,
    'records',jsonb_build_array(jsonb_build_object('id',sid,'kind','shopping')));
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END $$;
REVOKE ALL ON FUNCTION public.save_active_promotion(uuid,uuid,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.add_promotion_to_shopping(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.save_active_promotion(uuid,uuid,integer,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.add_promotion_to_shopping(uuid,uuid,jsonb) TO authenticated;
COMMIT;
