-- Add optional recipe-only labels. Existing recipes and stock are untouched.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE FUNCTION public.mutate_normalized_recipe(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'mutate_normalized_recipe';
  recipe_id text := p_payload->>'id';
  expected jsonb := p_payload->'expected';
  changes jsonb := p_payload->'changes';
  current_recipe jsonb;
  next_recipe jsonb;
  field_name text;
  attachment text;
  ingredient jsonb;
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
  receipt jsonb;
  linked jsonb := p_payload->'linkedShopping';
  linked_records jsonb := '[]'::jsonb;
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
    OR NOT p_payload ?& ARRAY['id','expected','changes']
    OR p_payload-ARRAY['id','expected','changes','linkedShopping']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'id') IS DISTINCT FROM 'string' OR nullif(btrim(recipe_id),'') IS NULL
    OR (expected<>'null'::jsonb AND (jsonb_typeof(expected) IS DISTINCT FROM 'object'
      OR expected->>'id' IS DISTINCT FROM recipe_id))
    OR (changes<>'null'::jsonb AND (jsonb_typeof(changes) IS DISTINCT FROM 'object'
      OR changes='{}'::jsonb
      OR changes-ARRAY['name','category','recipeUrl','recipeText','photoPath','pdfPath','ingredients',
        'recipeServings','recipeSteps','recipeIngredients','recipeToTry','recipeFreezable']<>'{}'::jsonb))
    OR (expected='null'::jsonb AND (changes='null'::jsonb OR NOT (changes ?& ARRAY['name','ingredients'])
      OR recipe_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')) THEN
    RAISE EXCEPTION 'Invalid recipe mutation' USING ERRCODE='22023';
  END IF;

  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  SELECT data INTO current_recipe FROM public.household_items
    WHERE household_id=p_household_id AND id=recipe_id AND kind='meal' FOR UPDATE;
  IF expected='null'::jsonb THEN
    IF EXISTS (SELECT 1 FROM public.household_items WHERE household_id=p_household_id AND id=recipe_id) THEN
      RAISE EXCEPTION 'Recipe already exists' USING ERRCODE='PT409';
    END IF;
  ELSIF current_recipe IS DISTINCT FROM expected OR current_recipe->>'freezerItemType'='ingredient' THEN
    RAISE EXCEPTION 'Recipe changed; reopen the recipe' USING ERRCODE='PT409';
  END IF;

  IF current_recipe ? 'shoppingIntents' AND jsonb_array_length(current_recipe->'shoppingIntents')>0
    AND (changes='null'::jsonb OR (changes ? 'recipeIngredients' AND changes->'recipeIngredients' IS DISTINCT FROM current_recipe->'recipeIngredients')
      OR (changes ? 'recipeServings' AND changes->'recipeServings' IS DISTINCT FROM current_recipe->'recipeServings')) THEN
    IF jsonb_typeof(linked) IS DISTINCT FROM 'object' OR linked-ARRAY['scope','shopping','intents']<>'{}'::jsonb
      OR NOT linked ?& ARRAY['scope','shopping'] OR (changes<>'null'::jsonb AND NOT linked ? 'intents') THEN
      RAISE EXCEPTION 'Linked shopping requires recalculation; refresh the app' USING ERRCODE='PT409';
    END IF;
    PERFORM public._linked_recipe_shopping_scope(p_household_id,linked->'scope');
    IF changes<>'null'::jsonb THEN
      PERFORM public._validate_recipe_shopping_intents(linked->'intents');
      IF (SELECT jsonb_agg(x-'omit' ORDER BY x->>'id') FROM jsonb_array_elements(linked->'intents') x)
        IS DISTINCT FROM (SELECT jsonb_agg(x-'omit' ORDER BY x->>'id') FROM jsonb_array_elements(current_recipe->'shoppingIntents') x) THEN
        RAISE EXCEPTION 'Recipe shopping target changed' USING ERRCODE='PT409';
      END IF;
    END IF;
  ELSIF linked IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected linked shopping update' USING ERRCODE='22023';
  END IF;

  IF changes='null'::jsonb THEN
    -- Do not delete a template referenced by any current or historical plan,
    -- nor a row carrying physical portions. Storage files are retained.
    IF current_recipe->'portions' IS DISTINCT FROM '0'::jsonb
      OR coalesce(current_recipe->'small','0'::jsonb) IS DISTINCT FROM '0'::jsonb
      OR current_recipe ? 'portionLocations'
      OR EXISTS (SELECT 1 FROM public.household_items WHERE household_id=p_household_id
        AND kind IN ('cook','plan') AND data->>'mealId'=recipe_id) THEN
      RAISE EXCEPTION 'Recipe has stored portions or plan references' USING ERRCODE='PT409';
    END IF;
  ELSE
    IF (changes ? 'recipeToTry' AND jsonb_typeof(changes->'recipeToTry') IS DISTINCT FROM 'boolean')
       OR (changes ? 'recipeFreezable' AND jsonb_typeof(changes->'recipeFreezable') NOT IN ('boolean','null')) THEN
      RAISE EXCEPTION 'Invalid recipe label' USING ERRCODE='22023';
    END IF;
    FOREACH field_name IN ARRAY ARRAY['name','category','recipeUrl','recipeText','photoPath','pdfPath'] LOOP
      IF changes ? field_name AND jsonb_typeof(changes->field_name) IS DISTINCT FROM 'string' THEN
        RAISE EXCEPTION 'Invalid recipe text field' USING ERRCODE='22023';
      END IF;
    END LOOP;
    IF changes ? 'name' AND (nullif(btrim(changes->>'name'),'') IS NULL OR length(changes->>'name')>300) THEN
      RAISE EXCEPTION 'Invalid recipe name' USING ERRCODE='22023';
    END IF;
    FOREACH field_name IN ARRAY ARRAY['photoPath','pdfPath'] LOOP
      IF changes ? field_name AND changes->field_name IS DISTINCT FROM current_recipe->field_name THEN
        attachment := changes->>field_name;
        IF attachment<>'' AND (left(attachment,length(p_household_id::text||'/recipes/'))<>p_household_id::text||'/recipes/'
          OR substring(attachment FROM length(p_household_id::text||'/recipes/')+1) !~
            CASE WHEN field_name='photoPath' THEN '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$' ELSE '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$' END) THEN
          RAISE EXCEPTION 'Invalid recipe attachment path' USING ERRCODE='22023';
        END IF;
      END IF;
    END LOOP;
    IF changes ? 'ingredients' THEN
      IF jsonb_typeof(changes->'ingredients') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invalid ingredients' USING ERRCODE='22023';
      END IF;
      FOR ingredient IN SELECT value FROM jsonb_array_elements(changes->'ingredients') LOOP
        IF jsonb_typeof(ingredient) IS DISTINCT FROM 'object'
          OR jsonb_typeof(ingredient->'name') IS DISTINCT FROM 'string'
          OR public._inventory_number(ingredient->'qty',9007199254740991,true)=0 THEN
          RAISE EXCEPTION 'Invalid legacy ingredient' USING ERRCODE='22023';
        END IF;
      END LOOP;
    END IF;
    IF expected='null'::jsonb THEN
      next_recipe := jsonb_build_object('id',recipe_id,'date',(clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date,
        'portions',0,'small',0,'location','Großer Gefrierschrank','box','','category','','recipeUrl','',
        'recipeText','','photoPath','','pdfPath','','ingredients','[]'::jsonb) || changes;
    ELSE
      next_recipe := current_recipe || changes;
      IF linked IS NOT NULL THEN next_recipe:=jsonb_set(next_recipe,'{shoppingIntents}',linked->'intents'); END IF;
    END IF;
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  IF changes='null'::jsonb THEN
    DELETE FROM public.household_items WHERE household_id=p_household_id AND id=recipe_id AND kind='meal';
  ELSIF expected='null'::jsonb THEN
    INSERT INTO public.household_items(household_id,id,kind,data,client)
      VALUES(p_household_id,recipe_id,'meal',next_recipe,NULL);
  ELSE
    UPDATE public.household_items SET data=next_recipe,client=NULL
      WHERE household_id=p_household_id AND id=recipe_id AND kind='meal';
  END IF;
  IF linked IS NOT NULL THEN linked_records:=public._apply_linked_recipe_shopping(p_household_id,linked->'shopping'); END IF;
  receipt := jsonb_build_object('action',action_name,'replayed',false,'recipeId',recipe_id,
    'deleted',changes='null'::jsonb,'records',jsonb_build_array(jsonb_build_object('id',recipe_id,'kind','meal'))||linked_records);
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.mutate_normalized_recipe(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mutate_normalized_recipe(uuid,uuid,jsonb) TO authenticated;
COMMIT;
