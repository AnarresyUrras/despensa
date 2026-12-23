-- Restore check/uncheck for plain, unlinked v2 shopping rows. This is not a purchase.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.set_normalized_manual_shopping_checked(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'set_normalized_manual_shopping_checked';
  item_id text := p_payload->>'id';
  requested jsonb := p_payload->'checked';
  expected jsonb := p_payload->'expected';
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
  item jsonb;
  receipt jsonb;
  physical boolean := starts_with(item_id,'physical-manual:');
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

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR p_payload-ARRAY['id','expected','checked']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'id') IS DISTINCT FROM 'string' OR nullif(btrim(item_id),'') IS NULL
    OR jsonb_typeof(expected) IS DISTINCT FROM 'object' OR expected->>'id' IS DISTINCT FROM item_id
    OR jsonb_typeof(requested) IS DISTINCT FROM 'boolean' OR jsonb_typeof(expected->'done') IS DISTINCT FROM 'boolean'
    OR (CASE WHEN physical THEN coalesce(expected->'cartChecked','false'::jsonb) ELSE expected->'done' END)=requested THEN
    RAISE EXCEPTION 'Invalid shopping check request' USING ERRCODE='22023';
  END IF;

  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  SELECT data INTO item FROM public.household_items
    WHERE household_id=p_household_id AND id=item_id AND kind='shopping' FOR UPDATE;
  IF NOT FOUND OR item IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'Shopping row changed; refresh the list' USING ERRCODE='PT409';
  END IF;

  -- Unlike the old shopping-done workflow, checking off a row must never
  -- purchase, reopen a purchase, or write a derived shopping decision.
  IF item_id ~ '^(auto|rez|check|dismiss|bought|restock):'
    OR item-(ARRAY['id','name','qty','done','unit','auto','note','stockId','productId','catalogProductId'] || CASE WHEN physical THEN ARRAY['recipeLink','cartChecked'] ELSE ARRAY[]::text[] END)<>'{}'::jsonb
    OR coalesce(item->'auto','false'::jsonb) IS DISTINCT FROM 'false'::jsonb
    OR item->>'stockId' IS NOT NULL OR item->>'productId' IS NOT NULL OR item->>'catalogProductId' IS NOT NULL
    OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string' OR nullif(btrim(item->>'name'),'') IS NULL
    OR jsonb_typeof(item->'qty') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'Shopping row is not a plain manual item' USING ERRCODE='PT409';
  END IF;
  IF public._inventory_number(item->'qty',9007199254740991,false)<=0 THEN
    RAISE EXCEPTION 'Shopping row quantity is invalid' USING ERRCODE='PT409';
  END IF;

  IF physical THEN
    IF item->'done' IS DISTINCT FROM 'false'::jsonb OR
       (item ? 'cartChecked' AND item->'cartChecked' IS DISTINCT FROM 'true'::jsonb) OR
       item->>'unit' NOT IN ('g','ml','Stk') OR item->>'unit' IS NULL OR length(item_id)>1024 THEN
      RAISE EXCEPTION 'Invalid pending recipe shortage' USING ERRCODE='PT409';
    END IF;
    IF starts_with(item_id,'physical-manual:linked:') THEN
      IF jsonb_typeof(item->'recipeLink') IS DISTINCT FROM 'object' OR
        substr(item_id,length('physical-manual:linked:')+1)::jsonb IS DISTINCT FROM
        jsonb_build_array(item->'recipeLink'->>'recipeId',item->'recipeLink'->>'sourceId',item->'recipeLink'->>'ingredientId') THEN
        RAISE EXCEPTION 'Invalid linked shortage' USING ERRCODE='PT409';
      END IF;
    ELSIF item ? 'recipeLink' OR substr(item_id,length('physical-manual:')+1)::jsonb IS DISTINCT FROM
      jsonb_build_array(normalize(lower(btrim(regexp_replace(item->>'name','[[:space:]]+',' ','g'))),NFC),item->>'unit') THEN
      RAISE EXCEPTION 'Invalid physical shortage identity' USING ERRCODE='PT409';
    END IF;
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  UPDATE public.household_items SET data=CASE WHEN NOT physical THEN jsonb_set(item,'{done}',requested) WHEN requested='true'::jsonb THEN item||'{"cartChecked":true}'::jsonb ELSE item-'cartChecked' END,client=NULL
    WHERE household_id=p_household_id AND id=item_id AND kind='shopping';

  receipt := jsonb_build_object('action',action_name,'replayed',false,'shoppingId',item_id,'checked',requested,
    'records',jsonb_build_array(jsonb_build_object('id',item_id,'kind','shopping')));
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.set_normalized_manual_shopping_checked(uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.set_normalized_manual_shopping_checked(uuid,uuid,jsonb) TO authenticated;


-- Old rows remain unchanged. Reset a cart indication when the actual need changes.
DO $migration$
DECLARE
 f regprocedure;
 definition text;
 old_text text;
 new_text text;
BEGIN
 FOR f,old_text,new_text IN SELECT * FROM (VALUES
 ('public.add_normalized_recipe_shortages(uuid,uuid,jsonb)'::regprocedure,
  $a$data=jsonb_set(data,'{qty}',entry->'qty')$a$,
  $b$data=jsonb_set(CASE WHEN data->'qty' IS DISTINCT FROM entry->'qty' THEN data-'cartChecked' ELSE data END,'{qty}',entry->'qty')$b$),
 ('public.confirm_normalized_recipe_purchase(uuid,uuid,jsonb)'::regprocedure,
  $a$data=jsonb_set(data,'{qty}',to_jsonb(remaining))$a$,
  $b$data=jsonb_set(data-'cartChecked','{qty}',to_jsonb(remaining))$b$),
 ('public.delete_normalized_manual_shopping_item(uuid,uuid,jsonb)'::regprocedure,
  $a$'catalogProductId','recipeLink']$a$,
  $b$'catalogProductId','recipeLink','cartChecked']$b$)
 ) changes LOOP
   definition:=pg_get_functiondef(f);
   IF length(definition)-length(replace(definition,old_text,''))<>length(old_text) THEN
     RAISE EXCEPTION 'Unexpected shopping definition: %',f;
   END IF;
   EXECUTE replace(definition,old_text,new_text);
 END LOOP;
END $migration$;
COMMIT;
