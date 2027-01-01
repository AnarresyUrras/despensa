-- #363: optional supermarket label for the manual usual price. Not a
-- purchase or observation. Patch only the fixed offer-validation block so
-- independent lifecycle/membership guards and permissions remain intact.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $migration$
DECLARE
  definition text;
  allowed_keys CONSTANT text := $anchor$next_offer-ARRAY['usualCents','targetCents','observations']<>'{}'::jsonb$anchor$;
  target_check CONSTANT text := $anchor$PERFORM public._inventory_number(next_offer->'targetCents',max_safe,true);$anchor$;
  validation CONSTANT text := $replacement$
      -- An older client can omit the new metadata when recording a quote.
      -- Retain the source only when the usual price has not changed.
      IF NOT next_offer ? 'usualRetailer' AND old_offer ? 'usualRetailer'
        AND next_offer->'usualCents' IS NOT DISTINCT FROM old_offer->'usualCents' THEN
        next_offer := next_offer || jsonb_build_object('usualRetailer',old_offer->'usualRetailer');
      END IF;
      IF next_offer ? 'usualRetailer' AND next_offer->'usualRetailer'<>'null'::jsonb THEN
        IF jsonb_typeof(next_offer->'usualRetailer') IS DISTINCT FROM 'string'
          OR btrim(next_offer->>'usualRetailer')=''
          OR btrim(next_offer->>'usualRetailer')<>next_offer->>'usualRetailer'
          OR length(next_offer->>'usualRetailer')>120
          OR next_offer->>'usualRetailer' ~ '[[:cntrl:]]'
          OR lower(next_offer->>'usualRetailer')='andere'
          OR NOT (
            next_offer->>'usualRetailer' IN ('Rewe','Kaufland','Lidl','Norma','Aldi')
            OR (old_offer->'usualRetailer' IS NOT DISTINCT FROM next_offer->'usualRetailer')
            OR EXISTS (SELECT 1 FROM public.household_items r
              WHERE r.household_id=p_household_id AND r.kind='retailer'
                AND r.data->>'name'=next_offer->>'usualRetailer')
          ) THEN
          RAISE EXCEPTION 'Invalid usual price retailer' USING ERRCODE='22023';
        END IF;
      END IF;
$replacement$;
BEGIN
  SELECT pg_get_functiondef('public.mutate_normalized_catalog_offer(uuid,uuid,jsonb)'::regprocedure) INTO definition;
  IF definition IS NULL
    OR (length(definition)-length(replace(definition,allowed_keys,'')))/length(allowed_keys)<>1
    OR (length(definition)-length(replace(definition,target_check,'')))/length(target_check)<>1 THEN
    RAISE EXCEPTION 'Unexpected catalog offer definition; stop instead of overwriting unrelated changes';
  END IF;
  definition := replace(definition,allowed_keys,$replacement$next_offer-ARRAY['usualCents','targetCents','observations','usualRetailer']<>'{}'::jsonb$replacement$);
  definition := replace(definition,target_check,target_check||validation);
  EXECUTE definition;
END
$migration$;

-- CREATE OR REPLACE retains the original owner/ACL; assert no expansion.
DO $verification$
BEGIN
  IF NOT has_function_privilege('authenticated','public.mutate_normalized_catalog_offer(uuid,uuid,jsonb)','EXECUTE') OR
    has_function_privilege('anon','public.mutate_normalized_catalog_offer(uuid,uuid,jsonb)','EXECUTE') OR
    has_function_privilege('service_role','public.mutate_normalized_catalog_offer(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected catalog offer permissions';
  END IF;
END
$verification$;
COMMIT;
