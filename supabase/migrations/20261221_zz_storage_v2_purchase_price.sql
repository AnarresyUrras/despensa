-- Server-side historical price reference for the normalized purchase RPC.
BEGIN;
CREATE FUNCTION public._storage_v2_purchase_reference(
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
