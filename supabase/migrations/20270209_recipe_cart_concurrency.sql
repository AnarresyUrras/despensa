-- Cart check state is a presentation-only acknowledgement, not a physical
-- requirement. Let concurrent cart checks coexist with recipe recalculation.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public._recipe_shopping_requirement_snapshot(row_data jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT CASE WHEN starts_with(row_data->>'id','physical-manual:linked:')
  AND row_data->'done'='false'::jsonb AND row_data->'cartChecked'='true'::jsonb
  AND jsonb_typeof(row_data->'recipeLink')='object'
  THEN CASE WHEN substr(row_data->>'id',length('physical-manual:linked:')+1)::jsonb=
     jsonb_build_array(row_data->'recipeLink'->>'recipeId',row_data->'recipeLink'->>'sourceId',row_data->'recipeLink'->>'ingredientId')
    THEN row_data-'cartChecked' ELSE row_data END
  ELSE row_data END
$$;
REVOKE ALL ON FUNCTION public._recipe_shopping_requirement_snapshot(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public._linked_recipe_shopping_scope(hid uuid, scope jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 k text;
 current_rows jsonb;
 expected_rows jsonb;
BEGIN
 IF jsonb_typeof(scope) IS DISTINCT FROM 'object' OR scope-ARRAY['meal','stock','product','cook','shopping']<>'{}'::jsonb
    OR NOT scope ?& ARRAY['meal','stock','product','cook','shopping'] THEN
   RAISE EXCEPTION 'Invalid shopping calculation snapshot' USING ERRCODE='22023';
 END IF;
 FOREACH k IN ARRAY ARRAY['meal','stock','product','cook','shopping'] LOOP
   expected_rows:=scope->k;
   SELECT coalesce(jsonb_agg(data ORDER BY id COLLATE "C"),'[]'::jsonb)
     INTO current_rows FROM public.household_items WHERE household_id=hid AND kind=k;
   IF k='shopping' AND jsonb_typeof(expected_rows)='array' THEN
     SELECT coalesce(jsonb_agg(public._recipe_shopping_requirement_snapshot(value) ORDER BY ordinality),'[]'::jsonb)
       INTO expected_rows FROM jsonb_array_elements(expected_rows) WITH ORDINALITY;
     SELECT coalesce(jsonb_agg(public._recipe_shopping_requirement_snapshot(value) ORDER BY ordinality),'[]'::jsonb)
       INTO current_rows FROM jsonb_array_elements(current_rows) WITH ORDINALITY;
   END IF;
   IF current_rows IS DISTINCT FROM expected_rows THEN
     RAISE EXCEPTION 'Shopping calculation changed; refresh recipe and stock' USING ERRCODE='PT409';
   END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION public._linked_recipe_shopping_scope(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- The shared household lock still serializes operations; the check RPC is
-- unchanged and retains exact compare-and-swap. Only recalculation ignores
-- cart-only differences, and only on valid linked recipe shopping rows.
DO $migration$
DECLARE
 definition text:=pg_get_functiondef('public._apply_linked_recipe_shopping(uuid,jsonb)'::regprocedure);
 anchor constant text:='current_row IS DISTINCT FROM entry->''expected''';
 replacement constant text:='public._recipe_shopping_requirement_snapshot(current_row) IS DISTINCT FROM public._recipe_shopping_requirement_snapshot(entry->''expected'')';
BEGIN
 IF length(definition)-length(replace(definition,anchor,''))<>length(anchor) THEN
   RAISE EXCEPTION 'Unexpected linked recipe shopping definition';
 END IF;
 EXECUTE replace(definition,anchor,replacement);
END $migration$;
COMMIT;
