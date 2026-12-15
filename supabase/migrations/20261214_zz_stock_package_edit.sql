-- RECIPE-03 (#128): extend atomic stock editing.
-- Preserve the installed freezer and structured recipe workflows.

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $migration$
DECLARE
  workflow regprocedure :=
    'public._apply_inventory_workflow(uuid,uuid,text,jsonb)'::regprocedure;

  definition text := pg_get_functiondef(workflow);

  old_fields constant text :=
    'permitted_keys := ARRAY[''name'',''location'',''closed'',''opened'',''unit'',''expiry'',''min'',''notes''];';

  new_fields constant text :=
    'permitted_keys := ARRAY[''name'',''location'',''closed'',''opened'',''unit'',''expiry'',''min'',''notes'',''packSize'',''packUnit'',''openedRemaining'',''remainingEstimated''];';

  old_expected constant text :=
    'expected_value := payload->''expected''->change_key;';

  new_expected constant text := $replacement$
expected_value := payload->'expected'->change_key;

        IF item_kind = 'stock'
           AND change_key = ANY(ARRAY[
             'packSize','packUnit','openedRemaining','remainingEstimated'
           ])
           AND current_value IS NULL THEN
          current_value := CASE
            WHEN change_key = 'remainingEstimated'
              THEN 'false'::jsonb
            ELSE 'null'::jsonb
          END;
        END IF;
$replacement$;

  old_validator constant text :=
    'ELSIF jsonb_typeof(payload->''changes''->change_key) IS DISTINCT FROM ''string'' THEN';

  new_validator constant text := $replacement$
ELSIF item_kind = 'stock'
          AND change_key = ANY(ARRAY[
            'packSize','packUnit','openedRemaining','remainingEstimated'
          ]) THEN
          -- Validate the complete merged record below.
          NULL;
        ELSIF jsonb_typeof(payload->'changes'->change_key)
          IS DISTINCT FROM 'string' THEN
$replacement$;

  old_merge constant text :=
    'item := item || (payload->''changes'');';

  new_merge constant text := $replacement$
item := item || (payload->'changes');

      IF item_kind = 'stock' THEN
        PERFORM public._validate_stock_package_metadata(item);
      END IF;
$replacement$;

BEGIN
  IF strpos(definition, 'recipeIngredients') = 0 THEN
    RAISE EXCEPTION
      'Structured recipe workflow not found';
  END IF;

  IF length(definition) -
       length(replace(definition, old_fields, ''))
       <> length(old_fields)
     OR length(definition) -
       length(replace(definition, old_expected, ''))
       <> length(old_expected)
     OR length(definition) -
       length(replace(definition, old_validator, ''))
       <> length(old_validator)
     OR length(definition) -
       length(replace(definition, old_merge, ''))
       <> length(old_merge) THEN
    RAISE EXCEPTION
      'Unexpected inventory workflow version';
  END IF;

  definition := replace(
    definition, old_fields, new_fields
  );

  definition := replace(
    definition, old_expected, new_expected
  );

  definition := replace(
    definition, old_validator, new_validator
  );

  definition := replace(
    definition, old_merge, new_merge
  );

  EXECUTE definition;

  IF strpos(
    pg_get_functiondef(workflow),
    'public._validate_stock_package_metadata(item)'
  ) = 0 THEN
    RAISE EXCEPTION
      'Stock package edit validation was not installed';
  END IF;
END;
$migration$;

COMMIT;
