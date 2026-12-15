-- RECIPE-03 (#128): atomic stock creation and adjustment.
-- Preserve authorization, row locks, movements and replay.
-- Existing inventory rows are not rewritten.

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $migration$
DECLARE
  workflow regprocedure :=
    'public._apply_inventory_workflow(uuid,uuid,text,jsonb)'
    ::regprocedure;

  adjustment regprocedure :=
    'public.adjust_inventory_quantity(uuid,uuid,text,text,integer)'
    ::regprocedure;

  workflow_definition text :=
    pg_get_functiondef(workflow);

  adjustment_definition text :=
    pg_get_functiondef(adjustment);

  old_create constant text :=
    'stock := payload->''stock'';';

  new_create constant text := $replacement$
stock := payload->'stock';

      PERFORM public._validate_stock_package_metadata(stock);
$replacement$;

  old_adjust constant text :=
    'item_data := jsonb_set(item_data, ARRAY[p_quantity], to_jsonb(next_quantity));';

  new_adjust constant text := $replacement$
item_data := jsonb_set(item_data, ARRAY[p_quantity], to_jsonb(next_quantity));

    IF p_quantity = 'opened' AND (
      item_data ? 'openedRemaining'
      OR item_data ? 'remainingEstimated'
    ) THEN

      item_data := item_data || jsonb_build_object(
        'openedRemaining', NULL,
        'remainingEstimated', false
      );

    END IF;

    PERFORM public._validate_stock_package_metadata(
      item_data
    );
$replacement$;

BEGIN
  IF strpos(
    workflow_definition,
    'public._validate_stock_package_metadata(item)'
  ) = 0 THEN
    RAISE EXCEPTION
      'Stock package edit migration is missing';
  END IF;

  IF length(workflow_definition) -
     length(replace(
       workflow_definition,
       old_create,
       ''
     )) <> length(old_create) THEN

    RAISE EXCEPTION
      'Unexpected stock creation workflow';

  END IF;

  IF length(adjustment_definition) -
     length(replace(
       adjustment_definition,
       old_adjust,
       ''
     )) <> length(old_adjust) THEN

    RAISE EXCEPTION
      'Unexpected inventory adjustment workflow';

  END IF;

  EXECUTE replace(
    workflow_definition,
    old_create,
    new_create
  );

  EXECUTE replace(
    adjustment_definition,
    old_adjust,
    new_adjust
  );

  IF strpos(
    pg_get_functiondef(workflow),
    'public._validate_stock_package_metadata(stock)'
  ) = 0 THEN

    RAISE EXCEPTION
      'Stock creation validation was not installed';

  END IF;

  IF strpos(
    pg_get_functiondef(adjustment),
    'public._validate_stock_package_metadata('
  ) = 0 THEN

    RAISE EXCEPTION
      'Stock adjustment validation was not installed';

  END IF;

END;
$migration$;

COMMIT;

SELECT
  'PASS: RECIPE-03 stock package workflows installed'
  AS result;
