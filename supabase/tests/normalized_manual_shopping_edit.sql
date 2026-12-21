-- Isolated PostgreSQL regression. All fictional fixtures are rolled back.
BEGIN;
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  member_id uuid := gen_random_uuid();
  outside_id uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  item_id constant text := 'manual-shopping:fixture';
  recipe_id constant text := 'physical-manual:["rice","g"]';
  item jsonb := jsonb_build_object('id',item_id,'name','Gefrierbeutel 1 Liter','qty',1,'note','Keep','done',false);
  recipe jsonb := jsonb_build_object('id',recipe_id,'name','Rice','qty',300,'unit','g','done',false);
  done jsonb := '{"id":"manual-shopping:completed","name":"Flour","qty":2,"done":true}'::jsonb;
  changed jsonb := item||'{"name":"Gefrierbeutel 2 Liter","qty":2.5}'::jsonb;
  request jsonb := jsonb_build_object('id',item_id,'expected',item,'name','Gefrierbeutel 2 Liter','qty',2.5);
  receipt jsonb;
  delete_receipt jsonb;
  delete_op uuid := gen_random_uuid();
  removable jsonb := '{"id":"manual-shopping:remove","name":"Typo","qty":1,"done":false}'::jsonb;
  chosen_recipe jsonb := '{"id":"physical-manual:[\"kidneybohnen (dosenangabe)\",\"g\"]","name":"Kidneybohnen (Dosenangabe)","qty":480,"unit":"g","done":false}'::jsonb;
  bad_recipe jsonb := '{"id":"physical-manual:[\"other\",\"g\"]","name":"Not its key","qty":11,"unit":"g","done":false}'::jsonb;
  bought jsonb := '{"id":"bought:legacy:stock","name":"Bread","qty":1,"done":true,"stockId":"historical-placement"}'::jsonb;
BEGIN
  INSERT INTO auth.users(id,aud,role,email)
    VALUES(owner_id,'authenticated','authenticated',owner_id||'@example.invalid'),
          (member_id,'authenticated','authenticated',member_id||'@example.invalid'),
          (outside_id,'authenticated','authenticated',outside_id||'@example.invalid');
  INSERT INTO public.households(id,name,join_code,created_by)
    VALUES(hid,'Manual shopping edit fictional test',upper(substr(replace(hid::text,'-',''),1,10)),owner_id);
  INSERT INTO public.household_members(household_id,user_id,role)
    VALUES(hid,owner_id,'owner'),(hid,member_id,'member');
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.edit_normalized_manual_shopping_item(hid,op,request);
    RAISE EXCEPTION 'Edit ran in a v1 household';
  EXCEPTION WHEN SQLSTATE 'PT426' THEN NULL; END;
  RESET ROLE;

  UPDATE public.household_storage_contracts SET version=2 WHERE household_id=hid;
  INSERT INTO public.household_storage_v2_transactions VALUES(hid,pg_current_xact_id());
  INSERT INTO public.household_items(household_id,id,kind,data) VALUES
    (hid,item_id,'shopping',item),(hid,recipe_id,'shopping',recipe),(hid,done->>'id','shopping',done),
    (hid,removable->>'id','shopping',removable),(hid,bought->>'id','shopping',bought),
    (hid,chosen_recipe->>'id','shopping',chosen_recipe),(hid,bad_recipe->>'id','shopping',bad_recipe);
  SET CONSTRAINTS ALL IMMEDIATE;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=hid;

  PERFORM set_config('request.jwt.claim.sub',outside_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.edit_normalized_manual_shopping_item(hid,op,request);
    RAISE EXCEPTION 'Edit ran for an outsider';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN
    PERFORM public.delete_normalized_manual_shopping_item(hid,delete_op,
      jsonb_build_object('id',removable->>'id','expected',removable));
    RAISE EXCEPTION 'Removal ran for an outsider';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  BEGIN
    PERFORM public.edit_normalized_manual_shopping_item(hid,op,
      jsonb_build_object('id',recipe_id,'expected',recipe,'name','Pasta','qty',1));
    RAISE EXCEPTION 'Recipe shortage was edited';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.edit_normalized_manual_shopping_item(hid,op,
      jsonb_build_object('id',done->>'id','expected',done,'name','Other','qty',1));
    RAISE EXCEPTION 'Completed item was edited';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.edit_normalized_manual_shopping_item(hid,op,request||'{"qty":0}'::jsonb);
    RAISE EXCEPTION 'Zero quantity was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.edit_normalized_manual_shopping_item(hid,op,request||'{"name":"  "}'::jsonb);
    RAISE EXCEPTION 'Blank name was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  receipt := public.edit_normalized_manual_shopping_item(hid,op,request);
  IF receipt IS DISTINCT FROM jsonb_build_object('action','edit_normalized_manual_shopping_item',
      'shoppingId',item_id,'name','Gefrierbeutel 2 Liter','qty',2.5,'replayed',false,
      'records',jsonb_build_array(jsonb_build_object('id',item_id,'kind','shopping'))) THEN
    RAISE EXCEPTION 'Incorrect edit receipt';
  END IF;
  IF public.edit_normalized_manual_shopping_item(hid,op,request) IS DISTINCT FROM receipt||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Replay did not return the same receipt';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',member_id::text,true);
  IF (SELECT data FROM public.household_items WHERE household_id=hid AND id=item_id) IS DISTINCT FROM changed THEN
    RAISE EXCEPTION 'Household member did not see the edit';
  END IF;
  BEGIN
    PERFORM public.edit_normalized_manual_shopping_item(hid,gen_random_uuid(),request||'{"qty":4}'::jsonb);
    RAISE EXCEPTION 'Stale original was accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.delete_normalized_manual_shopping_item(hid,delete_op,
      jsonb_build_object('id',item_id,'expected',item));
    RAISE EXCEPTION 'Removal accepted a stale original';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.delete_normalized_manual_shopping_item(hid,delete_op,
      jsonb_build_object('id',bad_recipe->>'id','expected',bad_recipe));
    RAISE EXCEPTION 'Removal accepted a malformed recipe shortage';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  BEGIN
    PERFORM public.delete_normalized_manual_shopping_item(hid,delete_op,
      jsonb_build_object('id',bought->>'id','expected',bought));
    RAISE EXCEPTION 'Removal deleted a purchase';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;

  delete_receipt := public.delete_normalized_manual_shopping_item(hid,delete_op,
    jsonb_build_object('id',removable->>'id','expected',removable));
  IF delete_receipt IS DISTINCT FROM jsonb_build_object('action','delete_normalized_manual_shopping_item',
      'shoppingId',removable->>'id','deleted',true,'replayed',false,
      'records',jsonb_build_array(jsonb_build_object('id',removable->>'id','kind','shopping'))) THEN
    RAISE EXCEPTION 'Incorrect removal receipt';
  END IF;
  IF public.delete_normalized_manual_shopping_item(hid,delete_op,
      jsonb_build_object('id',removable->>'id','expected',removable))
    IS DISTINCT FROM delete_receipt||'{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'Removal replay did not return the same receipt';
  END IF;
  PERFORM public.delete_normalized_manual_shopping_item(hid,gen_random_uuid(),
    jsonb_build_object('id',done->>'id','expected',done));
  delete_receipt := public.delete_normalized_manual_shopping_item(hid,gen_random_uuid(),
    jsonb_build_object('id',chosen_recipe->>'id','expected',chosen_recipe));
  IF delete_receipt->'deleted' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Recipe ingredient was not removed';
  END IF;
  RESET ROLE;

  IF (SELECT count(*) FROM public.household_items WHERE household_id=hid)<>4
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=item_id) IS DISTINCT FROM changed
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=recipe_id) IS DISTINCT FROM recipe
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=bought->>'id') IS DISTINCT FROM bought
    OR EXISTS(SELECT 1 FROM public.household_items WHERE household_id=hid AND id IN (removable->>'id',done->>'id',chosen_recipe->>'id'))
    OR (SELECT data FROM public.household_items WHERE household_id=hid AND id=bad_recipe->>'id') IS DISTINCT FROM bad_recipe
    OR (SELECT count(*) FROM public.inventory_operations WHERE household_id=hid)<>4
    OR EXISTS(SELECT 1 FROM public.household_storage_v2_transactions WHERE household_id=hid)
    OR has_function_privilege('anon','public.edit_normalized_manual_shopping_item(uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('anon','public.delete_normalized_manual_shopping_item(uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Edit changed protected rows or left an invalid ledger';
  END IF;
END;
$test$;
ROLLBACK;
SELECT 'PASS: v2 standalone and recipe shopping removal, edit, replay, permissions and stale updates' AS result;
