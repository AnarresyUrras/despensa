-- #337: Existing catalog metadata can be corrected without creating pricing.
-- Preserve historic purchase and manual-price snapshots; stock counts and
-- measured opened amounts stay unchanged. Existing clients remain compatible.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.mutate_normalized_catalog_offer(
  p_household_id uuid,p_operation_id uuid,p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'mutate_normalized_catalog_offer';
  max_safe constant numeric := 9007199254740991;
  pid text := p_payload->>'id';
  old_product jsonb;
  old_offer jsonb;
  next_product jsonb := p_payload->'product';
  next_offer jsonb := p_payload->'offer';
  location jsonb;
  observation jsonb;
  size_value numeric;
  package_changed boolean;
  current_stocks jsonb;
  stock jsonb;
  closed_count numeric;
  opened_count numeric;
  remainder numeric;
  seen text[] := ARRAY[]::text[];
  prior public.inventory_operations%ROWTYPE;
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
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

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR NOT p_payload ?& ARRAY['id','expectedProduct','expectedOffer','product','offer']
    OR p_payload-ARRAY['id','expectedProduct','expectedOffer','product','offer','expectedStocks']<>'{}'::jsonb
    OR (p_payload ? 'expectedStocks' AND jsonb_typeof(p_payload->'expectedStocks') IS DISTINCT FROM 'array')
    OR jsonb_typeof(p_payload->'id') IS DISTINCT FROM 'string'
    OR pid !~ '^product-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR octet_length(p_payload::text)>524288 THEN
    RAISE EXCEPTION 'Invalid normalized catalog request' USING ERRCODE='22023';
  END IF;
  SELECT * INTO prior FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  SELECT data INTO old_product FROM public.household_items WHERE household_id=p_household_id
    AND id=pid AND kind='product' FOR UPDATE;
  SELECT data INTO old_offer FROM public.normalized_catalog_offers WHERE household_id=p_household_id
    AND product_id=pid FOR UPDATE;
  IF coalesce(old_product,'null'::jsonb) IS DISTINCT FROM p_payload->'expectedProduct'
    OR coalesce(old_offer,'null'::jsonb) IS DISTINCT FROM p_payload->'expectedOffer' THEN
    RAISE EXCEPTION 'Catalog changed; reopen the product' USING ERRCODE='PT409';
  END IF;

  IF next_product='null'::jsonb THEN
    IF old_product IS NULL OR next_offer<>'null'::jsonb OR p_payload ? 'expectedStocks' THEN
      RAISE EXCEPTION 'Invalid catalog removal' USING ERRCODE='22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.household_items i WHERE i.household_id=p_household_id AND (
        (i.kind IN ('stock','shopping','purchase') AND i.data->>'productId'=pid)
        OR (i.kind='meal' AND (i.data->'ingredients' @> jsonb_build_array(jsonb_build_object('productId',pid))
          OR i.data->'recipeIngredients' @> jsonb_build_array(jsonb_build_object('productId',pid))))
        OR (i.kind='purchase' AND i.data->'lines' @> jsonb_build_array(jsonb_build_object('productId',pid)))
      )
    ) THEN
      RAISE EXCEPTION 'Product is still referenced' USING ERRCODE='PT409';
    END IF;
  ELSE
    IF jsonb_typeof(next_product) IS DISTINCT FROM 'object'
      OR NOT next_product ?& ARRAY['id','name','ean','categoryId','defaultLocationId','stockUnit','packSize','packUnit']
      OR next_product-ARRAY['id','name','ean','categoryId','defaultLocationId','stockUnit','packSize','packUnit','usage']<>'{}'::jsonb
      OR next_product->>'id' IS DISTINCT FROM pid
      OR jsonb_typeof(next_product->'name') IS DISTINCT FROM 'string'
      OR btrim(next_product->>'name')='' OR length(next_product->>'name')>300
      OR jsonb_typeof(next_product->'ean') IS DISTINCT FROM 'string'
      OR length(next_product->>'ean')>80
      OR (old_product IS NULL AND (next_product->'categoryId'<>'null'::jsonb OR next_product ? 'usage'
        OR next_product->>'ean' !~ '^[0-9]*$'
        OR next_product->>'stockUnit' IS DISTINCT FROM 'packages'))
      OR (old_product IS NOT NULL AND (
           old_product->'categoryId' IS DISTINCT FROM next_product->'categoryId'
        OR old_product->'usage' IS DISTINCT FROM next_product->'usage'
        OR (old_product->'stockUnit' IS DISTINCT FROM next_product->'stockUnit'
          AND NOT (old_product->'stockUnit'='null'::jsonb AND next_product->>'stockUnit' IS NOT DISTINCT FROM 'packages'))
        OR old_product->'ean' IS DISTINCT FROM next_product->'ean'
      )) THEN
      RAISE EXCEPTION 'Invalid catalog product metadata' USING ERRCODE='22023';
    END IF;
    IF next_product->>'defaultLocationId' IS NOT NULL THEN
      SELECT data INTO location FROM public.household_items
        WHERE household_id=p_household_id AND kind='location' AND id=next_product->>'defaultLocationId' FOR KEY SHARE;
      IF NOT FOUND OR (old_product->'defaultLocationId' IS DISTINCT FROM next_product->'defaultLocationId'
        AND lower(public._pantry_location_trim(public._pantry_location_name(location,2)))='gefrierschrank') THEN
        RAISE EXCEPTION 'Catalog destination unavailable' USING ERRCODE='PT409';
      END IF;
    END IF;
    IF (next_product->>'packSize' IS NULL) <> (next_product->>'packUnit' IS NULL) THEN
      RAISE EXCEPTION 'Incomplete package metadata' USING ERRCODE='22023';
    END IF;
    IF next_product->>'packSize' IS NOT NULL THEN
      IF next_product->>'packUnit' NOT IN ('g','ml','pieces') THEN
        RAISE EXCEPTION 'Invalid catalog package unit' USING ERRCODE='22023';
      END IF;
      size_value := public._inventory_number(next_product->'packSize',max_safe,next_product->>'packUnit'='pieces');
      IF size_value=0 THEN RAISE EXCEPTION 'Missing catalog package size' USING ERRCODE='22023'; END IF;
    END IF;
    package_changed := old_product IS NOT NULL AND
      (old_product->'packSize' IS DISTINCT FROM next_product->'packSize'
      OR old_product->'packUnit' IS DISTINCT FROM next_product->'packUnit');
    IF p_payload ? 'expectedStocks' AND NOT package_changed THEN
      RAISE EXCEPTION 'Unexpected package correction snapshot' USING ERRCODE='22023';
    END IF;
    IF package_changed THEN
      -- All normal v2 inventory writes acquire the same household lock first.
      -- Compare the complete reviewed set of stock rows under that lock.
      SELECT coalesce(jsonb_agg(data ORDER BY id COLLATE "C"),'[]'::jsonb) INTO current_stocks
        FROM public.household_items WHERE household_id=p_household_id AND kind='stock' AND data->>'productId'=pid;
      IF p_payload ? 'expectedStocks' THEN
        IF current_stocks IS DISTINCT FROM p_payload->'expectedStocks' THEN
          RAISE EXCEPTION 'Stock changed; reopen the product' USING ERRCODE='PT409';
        END IF;
      ELSIF current_stocks<>'[]'::jsonb THEN
        -- Keep the old guard for older clients which have not reviewed stock.
        RAISE EXCEPTION 'Confirm the package correction for current stock' USING ERRCODE='PT409';
      END IF;
      FOR stock IN SELECT value FROM jsonb_array_elements(current_stocks) LOOP
        closed_count := public._inventory_number(stock->'closed',max_safe,true);
        opened_count := public._inventory_number(stock->'opened',max_safe,true);
        IF closed_count+opened_count>max_safe OR (closed_count+opened_count)*size_value>max_safe THEN
          RAISE EXCEPTION 'Package size exceeds stock capacity' USING ERRCODE='22023';
        END IF;
        IF stock->>'openedRemaining' IS NOT NULL THEN
          IF size_value IS NULL OR old_product->'packUnit' IS DISTINCT FROM next_product->'packUnit' THEN
            RAISE EXCEPTION 'Package metadata incompatible with measured remaining amount' USING ERRCODE='22023';
          END IF;
          remainder := public._inventory_number(stock->'openedRemaining',max_safe,next_product->>'packUnit'='pieces');
          IF remainder>opened_count*size_value THEN
            RAISE EXCEPTION 'Opened amount exceeds corrected package capacity' USING ERRCODE='22023';
          END IF;
        END IF;
      END LOOP;
    END IF;
    IF btrim(next_product->>'ean')<>'' AND EXISTS(SELECT 1 FROM public.household_items
      WHERE household_id=p_household_id AND kind='product' AND id<>pid
      AND btrim(data->>'ean')=btrim(next_product->>'ean')) THEN
      RAISE EXCEPTION 'Barcode already exists' USING ERRCODE='PT409';
    END IF;
    IF next_offer='null'::jsonb THEN
      IF old_product IS NULL OR old_offer IS NOT NULL THEN
        RAISE EXCEPTION 'Missing reference price' USING ERRCODE='22023';
      END IF;
    ELSE
      IF jsonb_typeof(next_offer) IS DISTINCT FROM 'object'
        OR NOT next_offer ?& ARRAY['usualCents','targetCents','observations']
        OR next_offer-ARRAY['usualCents','targetCents','observations']<>'{}'::jsonb
        OR jsonb_typeof(next_offer->'observations') IS DISTINCT FROM 'array'
        OR jsonb_array_length(next_offer->'observations')>150 THEN
        RAISE EXCEPTION 'Invalid offer record' USING ERRCODE='22023';
      END IF;
      IF public._inventory_number(next_offer->'usualCents',max_safe,true)=0 THEN
        RAISE EXCEPTION 'Missing reference price' USING ERRCODE='22023';
      END IF;
      PERFORM public._inventory_number(next_offer->'targetCents',max_safe,true);
      FOR observation IN SELECT value FROM jsonb_array_elements(next_offer->'observations') LOOP
        IF jsonb_typeof(observation) IS DISTINCT FROM 'object'
          OR NOT observation ?& ARRAY['id','date','shop','amountCents','size','unit']
          OR observation-ARRAY['id','date','shop','amountCents','size','unit']<>'{}'::jsonb
          OR jsonb_typeof(observation->'id') IS DISTINCT FROM 'string'
          OR observation->>'id' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
          OR observation->>'id'=ANY(seen)
          OR jsonb_typeof(observation->'date') IS DISTINCT FROM 'string'
          OR observation->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          OR jsonb_typeof(observation->'shop') IS DISTINCT FROM 'string'
          OR btrim(observation->>'shop')='' OR length(observation->>'shop')>120
          OR observation->>'unit' IS NULL
          OR observation->>'unit' NOT IN ('g','ml','pieces') THEN
          RAISE EXCEPTION 'Invalid price observation' USING ERRCODE='22023';
        END IF;
        seen := array_append(seen,observation->>'id');
        PERFORM (observation->>'date')::date;
        IF public._inventory_number(observation->'amountCents',max_safe,true)=0
          OR public._inventory_number(observation->'size',max_safe,observation->>'unit'='pieces')=0 THEN
          RAISE EXCEPTION 'Invalid observed quantity or price' USING ERRCODE='22023';
        END IF;
      END LOOP;
    END IF;
  END IF;

  INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  IF next_product='null'::jsonb THEN
    DELETE FROM public.household_items WHERE household_id=p_household_id AND kind='product' AND id=pid;
  ELSE
    IF old_product IS NULL THEN
      INSERT INTO public.household_items(household_id,id,kind,data)
        VALUES(p_household_id,pid,'product',next_product);
    ELSIF next_product IS DISTINCT FROM old_product THEN
      UPDATE public.household_items SET data=next_product,client=NULL
        WHERE household_id=p_household_id AND id=pid AND kind='product';
    END IF;
    IF next_offer<>'null'::jsonb THEN
      INSERT INTO public.normalized_catalog_offers(household_id,product_id,data) VALUES(p_household_id,pid,next_offer)
        ON CONFLICT(household_id,product_id) DO UPDATE SET data=excluded.data;
    END IF;
  END IF;
  receipt := jsonb_build_object('action',action_name,'replayed',false,'productId',pid,
    'deleted',next_product='null'::jsonb,'records',jsonb_build_array(jsonb_build_object('id',pid,'kind','product')));
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.mutate_normalized_catalog_offer(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mutate_normalized_catalog_offer(uuid,uuid,jsonb) TO authenticated;
COMMIT;
