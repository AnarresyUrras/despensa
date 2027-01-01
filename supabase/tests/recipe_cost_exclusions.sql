-- Optional boolean metadata, no rows or Auth users required.
BEGIN;
DO $test$
DECLARE bad jsonb;
BEGIN
  PERFORM public._validate_structured_recipe_details('{"recipeIngredients":[{"name":"Salt","qty":null,"unit":"","ignoreCost":false},{"name":"Oil","qty":10,"unit":"ml","ignoreCost":true,"shoppingIngredientId":"legacy:1"},{"name":"Rice","qty":200,"unit":"g"}]}'::jsonb);
  FOREACH bad IN ARRAY ARRAY['"true"'::jsonb,'null'::jsonb,'1'::jsonb,'{}'::jsonb,'[]'::jsonb] LOOP
    BEGIN
      PERFORM public._validate_structured_recipe_details(jsonb_build_object('recipeIngredients',jsonb_build_array(jsonb_build_object('name','Oil','qty',10,'unit','ml','ignoreCost',bad))));
      RAISE EXCEPTION 'Non-boolean cost exclusion accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
  BEGIN
    PERFORM public._validate_structured_recipe_details('{"recipeIngredients":[{"name":"Test","qty":1,"unit":"g","ignoreCost":true,"unknown":true}]}'::jsonb);
    RAISE EXCEPTION 'Unknown ingredient field accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  IF has_function_privilege('anon','public._validate_structured_recipe_details(jsonb)','EXECUTE') OR
     has_function_privilege('authenticated','public._validate_structured_recipe_details(jsonb)','EXECUTE') OR
     has_function_privilege('service_role','public._validate_structured_recipe_details(jsonb)','EXECUTE') OR
     EXISTS(SELECT 1 FROM pg_proc WHERE oid='public._validate_structured_recipe_details(jsonb)'::regprocedure AND prosecdef)
  THEN RAISE EXCEPTION 'Validator security changed'; END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: recipe cost exclusions boolean and validator permissions';
