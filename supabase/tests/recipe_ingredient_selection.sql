-- Run in the isolated test database. No household data is changed.
BEGIN;
DO $test$
DECLARE
  invalid_id jsonb;
BEGIN
  PERFORM public._validate_structured_recipe_details('{"recipeIngredients":[{"name":"Rice","qty":100,"unit":"g","stockId":"rice"}]}');
  PERFORM public._validate_structured_recipe_details('{"recipeIngredients":[{"name":"Rice","qty":100,"unit":"g"}]}');
  FOREACH invalid_id IN ARRAY ARRAY['null'::jsonb, '12'::jsonb, '""'::jsonb, '" "'::jsonb, '{}'::jsonb] LOOP
    BEGIN
      PERFORM public._validate_structured_recipe_details(jsonb_build_object('recipeIngredients',jsonb_build_array(jsonb_build_object('name','Rice','qty',100,'unit','g','stockId',invalid_id))));
      RAISE EXCEPTION 'Invalid ingredient stock ID accepted: %', invalid_id;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
END;
$test$;
ROLLBACK;
SELECT 'PASS: RECIPE-03 ingredient selection validation' AS result;
