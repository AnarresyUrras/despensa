BEGIN;
CREATE FUNCTION public._storage_v2_purchase_line(
  p_household_id uuid, p_retailer_id text, p_line jsonb
) RETURNS jsonb LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  amount numeric;
  packages numeric;
  size numeric;
  reference bigint;
  product_id text := p_line->>'productId';
BEGIN
  IF jsonb_typeof(p_line) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_line->'id') IS DISTINCT FROM 'string'
    OR nullif(btrim(p_line->>'id'),'') IS NULL
    OR jsonb_typeof(p_line->'description') IS DISTINCT FROM 'string'
    OR nullif(btrim(p_line->>'description'),'') IS NULL
    OR jsonb_typeof(p_line->'amountCents') IS DISTINCT FROM 'number'
    OR coalesce(jsonb_typeof(p_line->'onOffer'),'null') NOT IN ('boolean','null')
  THEN RAISE EXCEPTION 'Invalid purchase line' USING ERRCODE='22023'; END IF;
  amount := (p_line->>'amountCents')::numeric;
  IF amount<0 OR amount>9007199254740991 OR amount<>trunc(amount) THEN
    RAISE EXCEPTION 'Invalid purchase cents' USING ERRCODE='22023';
  END IF;
  IF product_id IS NULL THEN
    IF p_line->>'locationId' IS NOT NULL OR p_line->>'packageCount' IS NOT NULL
      OR p_line->>'packSize' IS NOT NULL OR p_line->>'packUnit' IS NOT NULL THEN
      RAISE EXCEPTION 'Expense-only line has inventory metadata' USING ERRCODE='22023';
    END IF;
  ELSE
    IF jsonb_typeof(p_line->'productId') IS DISTINCT FROM 'string'
      OR nullif(btrim(product_id),'') IS NULL
      OR jsonb_typeof(p_line->'locationId') IS DISTINCT FROM 'string'
      OR nullif(btrim(p_line->>'locationId'),'') IS NULL
      OR jsonb_typeof(p_line->'packageCount') IS DISTINCT FROM 'number'
      OR jsonb_typeof(p_line->'packSize') IS DISTINCT FROM 'number'
      OR coalesce(p_line->>'packUnit','') NOT IN ('g','ml','pieces') THEN
      RAISE EXCEPTION 'Invalid inventory line' USING ERRCODE='22023';
    END IF;
    packages := (p_line->>'packageCount')::numeric;
    size := (p_line->>'packSize')::numeric;
    IF packages<=0 OR packages<>trunc(packages) OR size<=0
      OR packages*size>9007199254740991
      OR (p_line->>'packUnit'='pieces' AND size<>trunc(size)) THEN
      RAISE EXCEPTION 'Invalid package quantity' USING ERRCODE='22023';
    END IF;
    IF p_line->'onOffer'='true'::jsonb THEN
      reference := public._storage_v2_purchase_reference(p_household_id,product_id,
        p_retailer_id,p_line->>'packUnit',packages*size);
    END IF;
  END IF;
  RETURN jsonb_build_object('id',p_line->>'id','description',btrim(p_line->>'description'),
    'productId',product_id,'locationId',p_line->>'locationId',
    'packageCount',packages,'packSize',size,'packUnit',p_line->>'packUnit',
    'amountCents',amount,'onOffer',p_line->'onOffer','referenceAmountCents',reference,
    'savingsCents',CASE WHEN reference IS NOT NULL THEN greatest(0,reference-amount) END);
END;
$$;
REVOKE ALL ON FUNCTION public._storage_v2_purchase_line(uuid,text,jsonb)
 FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
