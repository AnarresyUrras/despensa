BEGIN;
DO $test$
DECLARE entry jsonb;
BEGIN
  PERFORM public._validate_structured_recipe_details('{"recipeIngredients":[{"name":"Rice","qty":100,"unit":"g","stockId":"old","productEan":"123","catalogProductId":"p1","reuseMapping":true}]}');
  FOREACH entry IN ARRAY ARRAY['{"reuseMapping":true}'::jsonb,'{"stockId":"old","productEan":123}'::jsonb,'{"stockId":"old","catalogProductId":" "}'::jsonb,'{"stockId":"old","reuseMapping":"true"}'::jsonb] LOOP
    BEGIN
      PERFORM public._validate_structured_recipe_details(jsonb_build_object('recipeIngredients',jsonb_build_array('{"name":"Rice","qty":100,"unit":"g"}'::jsonb || entry)));
      RAISE EXCEPTION 'Invalid reference accepted: %',entry;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
END;
$test$;
ROLLBACK;
SELECT 'PASS: RECIPE-03 reusable ingredient references' AS result;
