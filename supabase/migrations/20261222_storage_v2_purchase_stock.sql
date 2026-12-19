BEGIN;
CREATE FUNCTION public._storage_v2_purchase_stock(p_household_id uuid,p_line jsonb)
RETURNS text LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  product public.household_items%ROWTYPE;
  stock public.household_items%ROWTYPE;
  product_id text := p_line->>'productId';
  location_id text := p_line->>'locationId';
  quantity numeric := (p_line->>'packageCount')::numeric;
  new_count numeric;
  stock_id text;
BEGIN
  IF NOT public._storage_v2_write_authorized(p_household_id) THEN
    RAISE EXCEPTION 'Authorized v2 transaction required' USING ERRCODE='42501';
  END IF;
  IF product_id IS NULL THEN RETURN NULL; END IF;
  IF quantity IS NULL OR quantity<=0 OR quantity<>trunc(quantity)
    OR quantity>9007199254740991 THEN
    RAISE EXCEPTION 'Invalid replenishment quantity' USING ERRCODE='22023';
  END IF;
  -- Serialize stock creation and increments within the household.
  PERFORM 1 FROM public.households WHERE id=p_household_id FOR NO KEY UPDATE;
  SELECT * INTO product FROM public.household_items
    WHERE household_id=p_household_id AND id=product_id AND kind='product' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown purchase product' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM public.household_items WHERE household_id=p_household_id
    AND id=location_id AND kind='location' FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown purchase location' USING ERRCODE='22023'; END IF;
  IF product.data->>'packSize' IS NULL AND product.data->>'packUnit' IS NULL THEN
    UPDATE public.household_items SET data=data||jsonb_build_object(
      'packSize',p_line->'packSize','packUnit',p_line->'packUnit')
      WHERE household_id=p_household_id AND id=product_id;
  ELSIF product.data->'packSize' IS DISTINCT FROM p_line->'packSize'
    OR product.data->'packUnit' IS DISTINCT FROM p_line->'packUnit' THEN
    RAISE EXCEPTION 'Purchase package differs from product' USING ERRCODE='22023';
  END IF;
  IF (SELECT count(*) FROM public.household_items WHERE household_id=p_household_id
    AND kind='stock' AND data->>'productId'=product_id AND data->>'locationId'=location_id)>1 THEN
    RAISE EXCEPTION 'Duplicate product stock location' USING ERRCODE='22023';
  END IF;
  SELECT * INTO stock FROM public.household_items WHERE household_id=p_household_id
    AND kind='stock' AND data->>'productId'=product_id AND data->>'locationId'=location_id FOR UPDATE;
  IF FOUND THEN
    new_count:=public._inventory_number(stock.data->'closed',9007199254740991,false)+quantity;
    IF new_count>9007199254740991 THEN
      RAISE EXCEPTION 'Stock count exceeds safe range' USING ERRCODE='22023';
    END IF;
    UPDATE public.household_items SET data=jsonb_set(data,'{closed}',to_jsonb(new_count))
      WHERE household_id=p_household_id AND id=stock.id;
    RETURN stock.id;
  END IF;
  stock_id:='stock-'||gen_random_uuid()::text;
  INSERT INTO public.household_items(household_id,id,kind,data)
    VALUES(p_household_id,stock_id,'stock',jsonb_build_object('id',stock_id,
      'productId',product_id,'locationId',location_id,'closed',quantity,
      'opened',0,'openedRemaining',NULL,'min',0));
  RETURN stock_id;
END;
$$;
REVOKE ALL ON FUNCTION public._storage_v2_purchase_stock(uuid,jsonb)
 FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
