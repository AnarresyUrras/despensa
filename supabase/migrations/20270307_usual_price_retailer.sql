-- #363: optional supermarket label for the manual usual price. Not a
-- purchase or observation. Patch only the fixed offer-validation block so
-- independent lifecycle/membership guards and permissions remain intact.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $migration$
DECLARE
  target constant regprocedure := 'public.mutate_normalized_catalog_offer(uuid,uuid,jsonb)'::regprocedure;
  definition text;
  source_hash text;
  expected_after text;
  previous_acl aclitem[];
  current_acl aclitem[];
  previous_owner oid;
  current_owner oid;
  is_definer boolean;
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
  -- Only the reviewed original body or the exact #322-floor body may
  -- precede this transformation. Either order must converge to the same
  -- reviewed combined body without changing ownership or ACL.
  SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'),p.proacl,p.proowner,p.prosecdef
    INTO STRICT source_hash,previous_acl,previous_owner,is_definer FROM pg_proc p WHERE p.oid=target;
  IF NOT is_definer OR NOT has_function_privilege('authenticated',target,'EXECUTE')
    OR has_function_privilege('anon',target,'EXECUTE')
    OR has_function_privilege('service_role',target,'EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected catalog offer permissions or security mode';
  END IF;
  CASE source_hash
    WHEN 'e87f3efea9b9668786c4bf13e331d2853acb9861da74ce9dc8a9f24e4733705a' THEN
      expected_after:='44136b89ea386f6e345025f4bedf438c62b755ca724f4497ed0660ca0ed32b8d';
    WHEN '0320f84269d6a5e64c2f0ed031f520ed818d21009a5a56747b04f6138a56ceb6' THEN
      expected_after:='293e685eb1bc50e84c3f6d8886eefcf2058e5c3186579fd6f4c298cadac738a2';
    ELSE RAISE EXCEPTION 'Unexpected catalog offer source';
  END CASE;
  SELECT pg_get_functiondef(target) INTO definition;
  IF definition IS NULL
    OR (length(definition)-length(replace(definition,allowed_keys,'')))/length(allowed_keys)<>1
    OR (length(definition)-length(replace(definition,target_check,'')))/length(target_check)<>1 THEN
    RAISE EXCEPTION 'Unexpected catalog offer definition; stop instead of overwriting unrelated changes';
  END IF;
  definition := replace(definition,allowed_keys,$replacement$next_offer-ARRAY['usualCents','targetCents','observations','usualRetailer']<>'{}'::jsonb$replacement$);
  definition := replace(definition,target_check,target_check||validation);
  EXECUTE definition;
  SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'),p.proacl,p.proowner,p.prosecdef
    INTO STRICT source_hash,current_acl,current_owner,is_definer FROM pg_proc p WHERE p.oid=target;
  IF NOT is_definer OR source_hash IS DISTINCT FROM expected_after
    OR current_acl IS DISTINCT FROM previous_acl OR current_owner IS DISTINCT FROM previous_owner THEN
    RAISE EXCEPTION 'Catalog offer transformation changed unexpected source or permissions';
  END IF;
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
