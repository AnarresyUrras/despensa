-- Optional classification for portion-based freezer rows. No backfill or relabeling.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $migration$
DECLARE
  workflow regprocedure := 'public._apply_inventory_workflow(uuid,uuid,text,jsonb)'::regprocedure;
  definition text := pg_get_functiondef(workflow);
  fields text := 'permitted_keys := ARRAY[''name'',''date'',''portions'',''small'',''location'',''box'',''category'',''recipeUrl'',''recipeText'',''photoPath'',''pdfPath'',''ingredients'',''recipeServings'',''recipeSteps'',''recipeIngredients''];';
  validator text := 'ELSIF item_kind=''meal'' AND change_key=ANY(ARRAY[''recipeServings'',''recipeSteps'',''recipeIngredients'']) THEN';
  cooking text := '    IF medium_added+small_added>max_safe OR (action_name=''recook_meal'' AND medium_added+small_added=0) THEN';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.household_items'::regclass
      AND conname='household_items_freezer_item_type_check') THEN
    ALTER TABLE public.household_items ADD CONSTRAINT household_items_freezer_item_type_check CHECK (
      kind <> 'meal' OR NOT (data ? 'freezerItemType') OR
      ((jsonb_typeof(data->'freezerItemType') = 'string' AND data->>'freezerItemType' IN ('meal', 'ingredient')) IS TRUE)
    ) NOT VALID;
  END IF;
  IF strpos(definition, 'Freezer ingredients are not cooked meals') > 0
     AND strpos(definition, 'Freezer item type is invalid') > 0 THEN RETURN; END IF;
  IF length(definition)-length(replace(definition,fields,''))<>length(fields)
     OR length(definition)-length(replace(definition,validator,''))<>length(validator)
     OR length(definition)-length(replace(definition,cooking,''))<>length(cooking) THEN
    RAISE EXCEPTION 'Unexpected inventory workflow version; freezer item type not enabled';
  END IF;
  definition := replace(definition, fields, replace(fields, '''recipeIngredients''', '''recipeIngredients'',''freezerItemType'''));
  definition := replace(definition, validator, $new$
        ELSIF item_kind='meal' AND change_key='freezerItemType' THEN
          IF jsonb_typeof(payload->'changes'->change_key) IS DISTINCT FROM 'string'
             OR payload->'changes'->>change_key NOT IN ('meal','ingredient') THEN
            RAISE EXCEPTION 'Freezer item type is invalid' USING ERRCODE='22023';
          END IF;
          IF payload->'changes'->>change_key='ingredient' AND coalesce(item->>'freezerItemType','meal')<>'ingredient'
             AND EXISTS (SELECT 1 FROM public.household_items p WHERE p.household_id=hid
               AND p.data->>'mealId'=target_id AND (p.kind='cook' OR (p.kind='plan' AND p.data->'done' IS DISTINCT FROM 'true'::jsonb))) THEN
            RAISE EXCEPTION 'Remove this entry from the meal and cooking plans first' USING ERRCODE='PT409';
          END IF;
$new$ || validator);
  definition := replace(definition, cooking, $new$
    IF meal->>'freezerItemType'='ingredient' AND (
      action_name<>'create_cooked_meal' OR coalesce(meal->'ingredients','[]'::jsonb)<>'[]'::jsonb
      OR coalesce(meal->'recipeIngredients','[]'::jsonb)<>'[]'::jsonb
    ) THEN
      RAISE EXCEPTION 'Freezer ingredients are not cooked meals' USING ERRCODE='22023';
    END IF;
$new$ || cooking);
  EXECUTE definition;
END
$migration$;

ALTER TABLE public.household_items VALIDATE CONSTRAINT household_items_freezer_item_type_check;
COMMIT;
