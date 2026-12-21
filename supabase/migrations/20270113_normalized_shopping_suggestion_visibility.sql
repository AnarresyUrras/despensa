-- Store a reversible visibility decision, never the derived suggestion itself.
-- Installing these functions does not alter household data.
BEGIN;
SET LOCAL lock_timeout='5s';

-- V2 placements keep display names and stock units on normalized products.
-- Keep the existing legacy checks and their callers unchanged.
CREATE FUNCTION public._normalized_shopping_suggestions(hid uuid)
RETURNS TABLE(requirement_id text, quantity numeric, unit_name text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH stocks AS (
    SELECT i.id, i.seq, i.data||jsonb_build_object('name',p.data->>'name','unit',p.data->>'stockUnit') AS data
    FROM public.household_items i
    JOIN public.household_items p ON p.household_id=i.household_id AND p.kind='product' AND p.id=i.data->>'productId'
    WHERE i.household_id = hid AND i.kind = 'stock'
  ), ingredients AS (
    SELECT ing.value AS ingredient
    FROM public.household_items c
    JOIN public.household_items m
      ON m.household_id = c.household_id AND m.kind = 'meal'
     AND m.id = c.data->>'mealId'
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(m.data->'ingredients') = 'array'
        THEN m.data->'ingredients' ELSE '[]'::jsonb END
    ) AS ing(value)
    WHERE c.household_id = hid AND c.kind = 'cook'
      AND CASE WHEN jsonb_typeof(m.data->'recipeIngredients') = 'array'
        THEN jsonb_array_length(m.data->'recipeIngredients') = 0 ELSE true END
  ), resolved AS (
    SELECT matched.id AS stock_id,
      public._shopping_name(ingredient->>'name') AS name_key,
      coalesce(nullif(public._shopping_number(ingredient->'qty', 1), 0), 1) AS needed
    FROM ingredients
    LEFT JOIN LATERAL (
      SELECT s.id FROM stocks s
      WHERE s.id = ingredient->>'stockId'
        OR (coalesce(ingredient->>'name', '') <> ''
          AND public._shopping_name(s.data->>'name') = public._shopping_name(ingredient->>'name'))
      ORDER BY (s.id = ingredient->>'stockId') DESC NULLS LAST, s.seq, s.id
      LIMIT 1
    ) matched ON true
  ), by_stock AS (
    SELECT stock_id, sum(needed) AS needed FROM resolved
    WHERE stock_id IS NOT NULL GROUP BY stock_id
  ), requirements AS (
    SELECT 'auto:' || s.id AS rid,
      greatest(0, coalesce(n.needed, 0) + public._shopping_number(s.data->'min', 0)
        - public._shopping_number(s.data->'closed', 0)
        - public._shopping_number(s.data->'opened', 0)) AS qty,
      public._shopping_unit(s.data->>'unit') AS unit
    FROM stocks s LEFT JOIN by_stock n ON n.stock_id = s.id
    UNION ALL
    SELECT 'rez:' || name_key, sum(needed), NULL::text
    FROM resolved WHERE stock_id IS NULL AND name_key <> '' GROUP BY name_key
  )
  SELECT rid, qty, unit FROM requirements WHERE qty > 0
$$;

REVOKE ALL ON FUNCTION public._normalized_shopping_suggestions(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.set_normalized_shopping_suggestion_visibility(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'set_normalized_shopping_suggestion_visibility';
  rid text := p_payload->>'id';
  did text := 'dismiss:'||rid;
  hidden boolean;
  requested_name text := p_payload->>'name';
  now_ms bigint := floor(extract(epoch FROM statement_timestamp())*1000);
  prior public.inventory_operations%ROWTYPE;
  stored public.household_items%ROWTYPE;
  requirement record;
  saved jsonb;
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
    OR jsonb_typeof(p_payload->'id') IS DISTINCT FROM 'string'
    OR rid !~ '^(auto|rez):[^[:space:]]' OR char_length(rid)>1024
    OR jsonb_typeof(p_payload->'hidden') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'Invalid shopping suggestion request' USING ERRCODE='22023';
  END IF;
  hidden := (p_payload->>'hidden')::boolean;
  IF hidden THEN
    IF p_payload-ARRAY['id','hidden','name','qty']<>'{}'::jsonb
      OR jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string'
      OR nullif(btrim(requested_name),'') IS NULL OR char_length(requested_name)>400
      OR jsonb_typeof(p_payload->'qty') IS DISTINCT FROM 'number'
      OR public._inventory_number(p_payload->'qty',9007199254740991,false)<=0 THEN
      RAISE EXCEPTION 'Invalid suggestion expectation' USING ERRCODE='22023';
    END IF;
  ELSIF p_payload-ARRAY['id','hidden','expected']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'expected') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Expected hidden decision is required' USING ERRCODE='22023';
  END IF;

  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  SELECT * INTO stored FROM public.household_items WHERE household_id=p_household_id AND id=did FOR UPDATE;
  IF stored.id IS NOT NULL AND (stored.kind IS DISTINCT FROM 'shopping'
    OR stored.data->>'id' IS DISTINCT FROM did OR stored.data->>'dismissalFor' IS DISTINCT FROM rid
    OR stored.data->'auto' IS DISTINCT FROM 'true'::jsonb OR stored.data->'done' IS DISTINCT FROM 'false'::jsonb
    OR jsonb_typeof(stored.data->'dismissedUntil') IS DISTINCT FROM 'number') THEN
    RAISE EXCEPTION 'Existing record is not a suggestion decision' USING ERRCODE='PT409';
  END IF;
  IF hidden THEN
    IF stored.id IS NOT NULL AND (stored.data->>'dismissedUntil')::numeric>now_ms THEN
      RAISE EXCEPTION 'Suggestion is already hidden' USING ERRCODE='PT409';
    END IF;
    SELECT r.* INTO requirement FROM public._normalized_shopping_suggestions(p_household_id) r WHERE r.requirement_id=rid;
    IF NOT FOUND OR abs(requirement.quantity-(p_payload->>'qty')::numeric)>0.000000001 THEN
      RAISE EXCEPTION 'Shopping suggestion changed; refresh the list' USING ERRCODE='PT409';
    END IF;
    IF starts_with(rid,'auto:') THEN
      IF NOT EXISTS (SELECT 1 FROM public.household_items s
        JOIN public.household_items p ON p.household_id=s.household_id AND p.kind='product' AND p.id=s.data->>'productId'
        WHERE s.household_id=p_household_id AND s.kind='stock' AND s.id=substr(rid,6)
          AND p.data->>'name'=requested_name) THEN
        RAISE EXCEPTION 'Shopping suggestion name changed' USING ERRCODE='PT409';
      END IF;
    ELSIF public._shopping_name(requested_name) IS DISTINCT FROM substr(rid,5) THEN
      RAISE EXCEPTION 'Shopping ingredient does not match the suggestion' USING ERRCODE='PT409';
    END IF;
    IF EXISTS (SELECT 1 FROM public.household_items i
      WHERE i.household_id=p_household_id AND i.kind='shopping'
        AND i.data->'invalidated' IS DISTINCT FROM 'true'::jsonb AND (
          (i.id='check:'||rid AND i.data->>'checkedFor'=rid
           AND public._shopping_number(i.data->'qty',0)>=requirement.quantity
           AND (i.data->>'unit') IS NOT DISTINCT FROM requirement.unit_name)
          OR (starts_with(rid,'rez:') AND i.id=rid AND i.data->'done'='true'::jsonb
           AND public._shopping_number(i.data->'qty',0)>=requirement.quantity)
        )) THEN
      RAISE EXCEPTION 'Completed suggestions cannot be hidden' USING ERRCODE='PT409';
    END IF;
    saved := jsonb_build_object('id',did,'dismissalFor',rid,'dismissedUntil',now_ms+86400000,
      'decisionToken',p_operation_id,'name',requested_name,'auto',true,'done',false,'qty',1);
  ELSIF stored.id IS NULL OR stored.data IS DISTINCT FROM p_payload->'expected' THEN
    RAISE EXCEPTION 'Hidden suggestion changed; refresh the list' USING ERRCODE='PT409';
  END IF;

  INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  IF hidden AND stored.id IS NULL THEN
    INSERT INTO public.household_items(household_id,id,kind,data) VALUES(p_household_id,did,'shopping',saved);
  ELSIF hidden THEN
    UPDATE public.household_items SET data=saved,client=NULL WHERE household_id=p_household_id AND id=did AND kind='shopping';
  ELSE
    DELETE FROM public.household_items WHERE household_id=p_household_id AND id=did AND kind='shopping';
  END IF;

  receipt := jsonb_build_object('action',action_name,'replayed',false,'requirementId',rid,'hidden',hidden,
    'records',jsonb_build_array(jsonb_build_object('id',did,'kind','shopping')));
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.set_normalized_shopping_suggestion_visibility(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.set_normalized_shopping_suggestion_visibility(uuid,uuid,jsonb) TO authenticated;
COMMIT;
