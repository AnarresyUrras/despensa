-- Additive manual-shopping boundary. No household is marked strict by
-- installation; there is no public flag setter or marker-minting API.
-- Do not activate until all legacy routes, reads and channels are cut over.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE squiroo_mutation.strict_manual_shopping_homes (
  household_id uuid PRIMARY KEY REFERENCES public.households(id) ON DELETE CASCADE
);
CREATE TABLE squiroo_mutation.manual_shopping_scopes (
  household_id uuid PRIMARY KEY REFERENCES public.households(id) ON DELETE CASCADE,
  transaction_id xid8 NOT NULL,
  actor_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  workflow text NOT NULL CHECK (workflow IN (
    'add_normalized_manual_shopping_item',
    'edit_normalized_manual_shopping_item',
    'set_normalized_manual_shopping_checked',
    'delete_normalized_manual_shopping_item',
    'clear_normalized_completed_shopping_items'))
);
ALTER TABLE squiroo_mutation.strict_manual_shopping_homes ENABLE ROW LEVEL SECURITY;
ALTER TABLE squiroo_mutation.manual_shopping_scopes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE squiroo_mutation.strict_manual_shopping_homes,
  squiroo_mutation.manual_shopping_scopes FROM PUBLIC,anon,authenticated,service_role;

-- Called solely inside the original definer after the three household
-- locks. No receipt or business row is read before this check.
CREATE FUNCTION squiroo_mutation.require_manual_shopping_scope(hid uuid,op uuid,workflow_name text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NOT squiroo_mutation.allow_membership_session(hid) THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501';
  END IF;
  IF EXISTS(SELECT 1 FROM squiroo_mutation.strict_manual_shopping_homes WHERE household_id=hid)
    AND NOT EXISTS(
      SELECT 1 FROM squiroo_mutation.manual_shopping_scopes s
      JOIN public.household_members m ON m.household_id=s.household_id
        AND m.user_id=s.actor_id AND m.membership_id=s.membership_id
      WHERE s.household_id=hid AND s.actor_id=auth.uid() AND s.operation_id=op
        AND s.workflow=workflow_name AND s.transaction_id=pg_current_xact_id_if_assigned()
    ) THEN
    RAISE EXCEPTION 'Scoped manual shopping required' USING ERRCODE='42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.require_manual_shopping_scope(uuid,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;


-- Exact latest business body: 20270108_normalized_manual_shopping_add.sql.
CREATE OR REPLACE FUNCTION public.add_normalized_manual_shopping_item(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'add_normalized_manual_shopping_item';
  item_id text := 'manual-shopping:'||p_operation_id;
  item_name text := p_payload->>'name';
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
  receipt jsonb;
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
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  PERFORM squiroo_mutation.require_manual_shopping_scope(p_household_id,p_operation_id,action_name);

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR p_payload-'name'<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string'
    OR char_length(item_name) NOT BETWEEN 1 AND 300
    OR item_name ~ '[[:cntrl:]]'
    OR item_name IS DISTINCT FROM btrim(item_name,
      U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') THEN
    RAISE EXCEPTION 'Invalid manual shopping item name' USING ERRCODE='22023';
  END IF;
  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  INSERT INTO public.household_items(household_id,id,kind,data,client)
    VALUES(p_household_id,item_id,'shopping',
      jsonb_build_object('id',item_id,'name',item_name,'qty',1,'done',false),NULL);

  receipt := jsonb_build_object('action',action_name,'replayed',false,'shoppingId',item_id,
    'records',jsonb_build_array(jsonb_build_object('id',item_id,'kind','shopping')));
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

-- Exact latest business body: 20270110_normalized_manual_shopping_edit.sql.
CREATE OR REPLACE FUNCTION public.edit_normalized_manual_shopping_item(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'edit_normalized_manual_shopping_item';
  item_id text := p_payload->>'id';
  requested_name text := p_payload->>'name';
  requested_qty jsonb := p_payload->'qty';
  expected jsonb := p_payload->'expected';
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
  item jsonb;
  receipt jsonb;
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
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  PERFORM squiroo_mutation.require_manual_shopping_scope(p_household_id,p_operation_id,action_name);

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR p_payload-ARRAY['id','expected','name','qty']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'id') IS DISTINCT FROM 'string' OR nullif(btrim(item_id),'') IS NULL
    OR jsonb_typeof(expected) IS DISTINCT FROM 'object' OR expected->>'id' IS DISTINCT FROM item_id
    OR expected->'done' IS DISTINCT FROM 'false'::jsonb
    OR jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string'
    OR char_length(requested_name) NOT BETWEEN 1 AND 300
    OR requested_name ~ '[[:cntrl:]]'
    OR requested_name IS DISTINCT FROM btrim(requested_name,
      U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
    OR jsonb_typeof(requested_qty) IS DISTINCT FROM 'number'
    OR (expected->>'name' IS NOT DISTINCT FROM requested_name AND expected->'qty' IS NOT DISTINCT FROM requested_qty) THEN
    RAISE EXCEPTION 'Invalid shopping edit request' USING ERRCODE='22023';
  END IF;
  IF public._inventory_number(requested_qty,9007199254740991,false)<=0 THEN
    RAISE EXCEPTION 'Invalid shopping quantity' USING ERRCODE='22023';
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

  -- Preserve all other data and never rewrite generated needs or history.
  IF item_id ~ '^(auto|rez|check|dismiss|bought|restock|physical-manual):'
    OR item-ARRAY['id','name','qty','done','unit','auto','note','stockId','productId','catalogProductId']<>'{}'::jsonb
    OR coalesce(item->'auto','false'::jsonb) IS DISTINCT FROM 'false'::jsonb
    OR item->>'stockId' IS NOT NULL OR item->>'productId' IS NOT NULL OR item->>'catalogProductId' IS NOT NULL
    OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string' OR nullif(btrim(item->>'name'),'') IS NULL
    OR jsonb_typeof(item->'qty') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'Shopping row is not a plain manual item' USING ERRCODE='PT409';
  END IF;
  IF public._inventory_number(item->'qty',9007199254740991,false)<=0 THEN
    RAISE EXCEPTION 'Shopping row quantity is invalid' USING ERRCODE='PT409';
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  UPDATE public.household_items SET data=item||jsonb_build_object('name',requested_name,'qty',requested_qty),client=NULL
    WHERE household_id=p_household_id AND id=item_id AND kind='shopping';

  receipt := jsonb_build_object('action',action_name,'replayed',false,'shoppingId',item_id,'name',requested_name,'qty',requested_qty,
    'records',jsonb_build_array(jsonb_build_object('id',item_id,'kind','shopping')));
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

-- Exact latest business body: 20270208_recipe_shopping_cart.sql.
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
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  PERFORM squiroo_mutation.require_manual_shopping_scope(p_household_id,p_operation_id,action_name);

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

-- Exact latest business body: 20270206_linked_recipe_shopping.sql plus 20270208 cartChecked patch.
CREATE OR REPLACE FUNCTION public.delete_normalized_manual_shopping_item(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'delete_normalized_manual_shopping_item';
  item_id text := p_payload->>'id';
  expected jsonb := p_payload->'expected';
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
  item jsonb;
  receipt jsonb;
  prefix constant text := 'physical-manual:';
  shortage_key jsonb;
  unit text;
  linked_meal jsonb;
  linked_intents jsonb;
  records jsonb;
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
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  PERFORM squiroo_mutation.require_manual_shopping_scope(p_household_id,p_operation_id,action_name);

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR p_payload-ARRAY['id','expected']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'id') IS DISTINCT FROM 'string' OR nullif(btrim(item_id),'') IS NULL
    OR jsonb_typeof(expected) IS DISTINCT FROM 'object' OR expected->>'id' IS DISTINCT FROM item_id
    OR jsonb_typeof(expected->'done') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'Invalid shopping removal request' USING ERRCODE='22023';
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

  -- Block automatic entries and purchase history for both manual row types.
  IF item_id ~ '^(auto|rez|check|dismiss|bought|restock):'
    OR item-ARRAY['id','name','qty','done','unit','auto','note','stockId','productId','catalogProductId','recipeLink','cartChecked']<>'{}'::jsonb
    OR coalesce(item->'auto','false'::jsonb) IS DISTINCT FROM 'false'::jsonb
    OR item->>'stockId' IS NOT NULL OR item->>'productId' IS NOT NULL OR item->>'catalogProductId' IS NOT NULL
    OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string' OR nullif(btrim(item->>'name'),'') IS NULL
    OR jsonb_typeof(item->'qty') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'Shopping row is not a plain manual item' USING ERRCODE='PT409';
  END IF;
  IF public._inventory_number(item->'qty',9007199254740991,false)<=0 THEN
    RAISE EXCEPTION 'Shopping row quantity is invalid' USING ERRCODE='PT409';
  END IF;

  IF starts_with(item_id,'physical-manual:linked:') THEN
    IF item->'done' IS DISTINCT FROM 'false'::jsonb OR jsonb_typeof(item->'recipeLink') IS DISTINCT FROM 'object'
      OR substr(item_id,length('physical-manual:linked:')+1)::jsonb IS DISTINCT FROM jsonb_build_array(
       item->'recipeLink'->>'recipeId',item->'recipeLink'->>'sourceId',item->'recipeLink'->>'ingredientId') THEN
      RAISE EXCEPTION 'Invalid linked ingredient' USING ERRCODE='PT409';
    END IF;
  ELSIF starts_with(item_id,prefix) THEN
    unit := item->>'unit';
    IF item->'done' IS DISTINCT FROM 'false'::jsonb
      OR jsonb_typeof(item->'unit') IS DISTINCT FROM 'string' OR unit NOT IN ('g','ml','Stk')
      OR char_length(item_id)>1024 OR char_length(item->>'name')>400 THEN
      RAISE EXCEPTION 'Shopping row is not a pending manual recipe ingredient' USING ERRCODE='PT409';
    END IF;
    BEGIN
      shortage_key := substr(item_id,length(prefix)+1)::jsonb;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'Invalid manual recipe ingredient identity' USING ERRCODE='PT409';
    END;
    IF jsonb_typeof(shortage_key) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid manual recipe ingredient identity' USING ERRCODE='PT409';
    END IF;
    IF jsonb_array_length(shortage_key)<>2 OR jsonb_typeof(shortage_key->0) IS DISTINCT FROM 'string'
      OR shortage_key->>0 IS DISTINCT FROM normalize(lower(btrim(regexp_replace(item->>'name','[[:space:]]+',' ','g'))),NFC)
      OR shortage_key->>1 IS DISTINCT FROM unit THEN
      RAISE EXCEPTION 'Invalid manual recipe ingredient identity' USING ERRCODE='PT409';
    END IF;
  END IF;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  records:=jsonb_build_array(jsonb_build_object('id',item_id,'kind','shopping'));
  IF starts_with(item_id,'physical-manual:linked:') THEN
    SELECT data INTO linked_meal FROM public.household_items WHERE household_id=p_household_id AND kind='meal' AND id=item->'recipeLink'->>'recipeId' FOR UPDATE;
    IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(linked_meal->'shoppingIntents','[]'::jsonb)) x
      WHERE x->>'id'=item->'recipeLink'->>'sourceId') THEN
      RAISE EXCEPTION 'Linked source changed' USING ERRCODE='PT409';
    END IF;
    SELECT jsonb_agg(CASE WHEN x->>'id'=item->'recipeLink'->>'sourceId'
      THEN jsonb_set(x,'{omit}',(SELECT jsonb_agg(DISTINCT value) FROM jsonb_array_elements(coalesce(x->'omit','[]'::jsonb)||jsonb_build_array(item->'recipeLink'->>'ingredientId')) value))
      ELSE x END ORDER BY ord) INTO linked_intents
      FROM jsonb_array_elements(linked_meal->'shoppingIntents') WITH ORDINALITY t(x,ord);
    UPDATE public.household_items SET data=jsonb_set(data,'{shoppingIntents}',linked_intents)
      WHERE household_id=p_household_id AND id=item->'recipeLink'->>'recipeId' AND kind='meal';
    records:=records||jsonb_build_array(jsonb_build_object('id',item->'recipeLink'->>'recipeId','kind','meal'));
  END IF;
  DELETE FROM public.household_items WHERE household_id=p_household_id AND id=item_id AND kind='shopping';

  receipt := jsonb_build_object('action',action_name,'replayed',false,'shoppingId',item_id,'deleted',true,
    'records',records);
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

-- Exact latest business body: 20270112_normalized_shopping_completed_cleanup.sql.
CREATE OR REPLACE FUNCTION public.clear_normalized_completed_shopping_items(
  p_household_id uuid, p_operation_id uuid, p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'clear_normalized_completed_shopping_items';
  prefix constant text := 'physical-manual:';
  items jsonb := p_payload->'items';
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
  expected jsonb;
  item jsonb;
  item_id text;
  ids text[] := ARRAY[]::text[];
  records jsonb := '[]'::jsonb;
  shortage_key jsonb;
  unit text;
  deleted_count integer;
  receipt jsonb;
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
  IF NOT FOUND THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE='42501'; END IF;
  PERFORM squiroo_mutation.require_manual_shopping_scope(p_household_id,p_operation_id,action_name);

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR p_payload-'items'<>'{}'::jsonb
    OR jsonb_typeof(items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid shopping cleanup request' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(items) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Invalid shopping cleanup size' USING ERRCODE='22023';
  END IF;

  SELECT * INTO prior FROM public.inventory_operations
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;

  -- Validate and lock every visible original before authorizing any deletion.
  -- If someone has reopened or changed one entry, the whole request conflicts.
  FOR expected IN SELECT value FROM jsonb_array_elements(items) LOOP
    item_id := expected->>'id';
    IF jsonb_typeof(expected) IS DISTINCT FROM 'object'
      OR jsonb_typeof(expected->'id') IS DISTINCT FROM 'string' OR nullif(btrim(item_id),'') IS NULL
      OR expected->'done' IS DISTINCT FROM 'true'::jsonb OR item_id=ANY(ids) THEN
      RAISE EXCEPTION 'Invalid shopping cleanup item' USING ERRCODE='22023';
    END IF;
    SELECT data INTO item FROM public.household_items
      WHERE household_id=p_household_id AND id=item_id AND kind='shopping' FOR UPDATE;
    IF NOT FOUND OR item IS DISTINCT FROM expected THEN
      RAISE EXCEPTION 'Shopping row changed; refresh the list' USING ERRCODE='PT409';
    END IF;
    -- Block automatic entries and purchase history for both manual row types.
    IF item_id ~ '^(auto|rez|check|dismiss|bought|restock):'
      OR item-ARRAY['id','name','qty','done','unit','auto','note','stockId','productId','catalogProductId']<>'{}'::jsonb
      OR coalesce(item->'auto','false'::jsonb) IS DISTINCT FROM 'false'::jsonb
      OR item->>'stockId' IS NOT NULL OR item->>'productId' IS NOT NULL OR item->>'catalogProductId' IS NOT NULL
      OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string' OR nullif(btrim(item->>'name'),'') IS NULL
      OR jsonb_typeof(item->'qty') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'Shopping row is not a plain manual item' USING ERRCODE='PT409';
    END IF;
    IF public._inventory_number(item->'qty',9007199254740991,false)<=0 THEN
      RAISE EXCEPTION 'Shopping row quantity is invalid' USING ERRCODE='PT409';
    END IF;

    IF starts_with(item_id,prefix) THEN
      unit := item->>'unit';
      IF jsonb_typeof(item->'unit') IS DISTINCT FROM 'string' OR unit NOT IN ('g','ml','Stk')
        OR char_length(item_id)>1024 OR char_length(item->>'name')>400 THEN
        RAISE EXCEPTION 'Shopping row is not a completed manual recipe ingredient' USING ERRCODE='PT409';
      END IF;
      BEGIN
        shortage_key := substr(item_id,length(prefix)+1)::jsonb;
      EXCEPTION WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'Invalid manual recipe ingredient identity' USING ERRCODE='PT409';
      END;
      IF jsonb_typeof(shortage_key) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invalid manual recipe ingredient identity' USING ERRCODE='PT409';
      END IF;
      IF jsonb_array_length(shortage_key)<>2 OR jsonb_typeof(shortage_key->0) IS DISTINCT FROM 'string'
        OR shortage_key->>0 IS DISTINCT FROM normalize(lower(btrim(regexp_replace(item->>'name','[[:space:]]+',' ','g'))),NFC)
        OR shortage_key->>1 IS DISTINCT FROM unit THEN
        RAISE EXCEPTION 'Invalid manual recipe ingredient identity' USING ERRCODE='PT409';
      END IF;
    END IF;

    ids := array_append(ids,item_id);
    records := records||jsonb_build_array(jsonb_build_object('id',item_id,'kind','shopping'));
  END LOOP;

  INSERT INTO public.household_storage_v2_transactions(household_id,transaction_id)
    VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  DELETE FROM public.household_items WHERE household_id=p_household_id AND id=ANY(ids) AND kind='shopping';
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  IF deleted_count <> cardinality(ids) THEN
    RAISE EXCEPTION 'Shopping cleanup changed; refresh the list' USING ERRCODE='PT409';
  END IF;

  receipt := jsonb_build_object('action',action_name,'replayed',false,
    'deletedCount',deleted_count,'records',records);
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt
    WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;

-- Fixed, non-exposed definer: it can run only the reviewed five operations.
-- An authenticated SQL caller cannot mint an independent scope, select a
-- callable routine by name, or bypass the exact membership/receipt check.
CREATE FUNCTION squiroo_mutation.run_manual_shopping_scope(
  hid uuid,mid uuid,op uuid,workflow_name text,payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE receipt jsonb;
BEGIN
  IF op IS NULL OR workflow_name IS NULL OR workflow_name NOT IN (
    'add_normalized_manual_shopping_item',
    'edit_normalized_manual_shopping_item',
    'set_normalized_manual_shopping_checked',
    'delete_normalized_manual_shopping_item',
    'clear_normalized_completed_shopping_items') OR jsonb_typeof(payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid manual shopping workflow' USING ERRCODE='22023';
  END IF;
  PERFORM squiroo_mutation.lock_scope(hid,mid,op);
  INSERT INTO squiroo_mutation.manual_shopping_scopes
    VALUES(hid,pg_current_xact_id(),auth.uid(),mid,op,workflow_name);
  CASE workflow_name
    WHEN 'add_normalized_manual_shopping_item' THEN receipt:=public.add_normalized_manual_shopping_item(hid,op,payload);
    WHEN 'edit_normalized_manual_shopping_item' THEN receipt:=public.edit_normalized_manual_shopping_item(hid,op,payload);
    WHEN 'set_normalized_manual_shopping_checked' THEN receipt:=public.set_normalized_manual_shopping_checked(hid,op,payload);
    WHEN 'delete_normalized_manual_shopping_item' THEN receipt:=public.delete_normalized_manual_shopping_item(hid,op,payload);
    WHEN 'clear_normalized_completed_shopping_items' THEN receipt:=public.clear_normalized_completed_shopping_items(hid,op,payload);
    ELSE RAISE EXCEPTION 'Invalid manual shopping workflow' USING ERRCODE='22023';
  END CASE;
  DELETE FROM squiroo_mutation.manual_shopping_scopes
    WHERE household_id=hid AND transaction_id=pg_current_xact_id()
      AND actor_id=auth.uid() AND membership_id=mid AND operation_id=op AND workflow=workflow_name;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing private manual shopping scope' USING ERRCODE='42501'; END IF;
  RETURN receipt;
END;
$$;
REVOKE ALL ON FUNCTION squiroo_mutation.run_manual_shopping_scope(uuid,uuid,uuid,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION squiroo_mutation.run_manual_shopping_scope(uuid,uuid,uuid,text,jsonb) TO authenticated;


-- Preserve existing public INVOKER facade and the other 36 routes.
CREATE OR REPLACE FUNCTION public.run_membership_inventory_workflow(
  p_household_id uuid,p_membership_id uuid,p_operation_id uuid,p_workflow text,p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF p_operation_id IS NULL OR p_workflow IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid membership workflow' USING ERRCODE='22023';
  END IF;
  IF p_workflow IN (
    'add_normalized_manual_shopping_item',
    'edit_normalized_manual_shopping_item',
    'set_normalized_manual_shopping_checked',
    'delete_normalized_manual_shopping_item',
    'clear_normalized_completed_shopping_items') THEN
    RETURN squiroo_mutation.run_manual_shopping_scope(
      p_household_id,p_membership_id,p_operation_id,p_workflow,p_payload);
  END IF;
  PERFORM squiroo_mutation.lock_scope(p_household_id,p_membership_id,p_operation_id);
  CASE p_workflow
    WHEN 'complete_normalized_cooking' THEN RETURN public.complete_normalized_cooking(p_household_id,p_operation_id,p_payload);
    WHEN 'recook_normalized_meal' THEN RETURN public.recook_normalized_meal(p_household_id,p_operation_id,p_payload);
    WHEN 'set_normalized_cooking_slot' THEN RETURN public.set_normalized_cooking_slot(p_household_id,p_operation_id,p_payload);
    WHEN 'set_normalized_dated_meal_plan' THEN RETURN public.set_normalized_dated_meal_plan(p_household_id,p_operation_id,p_payload);
    WHEN 'complete_normalized_dated_meal_plan' THEN RETURN public.complete_normalized_dated_meal_plan(p_household_id,p_operation_id,p_payload);
    WHEN 'clear_normalized_meal_plan_history' THEN RETURN public.clear_normalized_meal_plan_history(p_household_id,p_operation_id,p_payload);
    WHEN 'assign_normalized_recipe_stock' THEN RETURN public.assign_normalized_recipe_stock(p_household_id,p_operation_id,p_payload);
    WHEN 'mutate_normalized_recipe' THEN RETURN public.mutate_normalized_recipe(p_household_id,p_operation_id,p_payload);
    WHEN 'move_normalized_pantry_stock' THEN RETURN public.move_normalized_pantry_stock(p_household_id,p_operation_id,p_payload);
    WHEN 'move_normalized_stock_to_freezer' THEN RETURN public.move_normalized_stock_to_freezer(p_household_id,p_operation_id,p_payload);
    WHEN 'create_normalized_manual_stock' THEN RETURN public.create_normalized_manual_stock(p_household_id,p_operation_id,p_payload);
    WHEN 'create_existing_normalized_stock' THEN RETURN public.create_existing_normalized_stock(p_household_id,p_operation_id,p_payload);
    WHEN 'edit_normalized_stock' THEN RETURN public.edit_normalized_stock(p_household_id,p_operation_id,p_payload);
    WHEN 'delete_normalized_stock' THEN RETURN public.delete_normalized_stock(p_household_id,p_operation_id,p_payload);
    WHEN 'rename_normalized_pantry_location' THEN RETURN public.rename_normalized_pantry_location(p_household_id,p_operation_id,p_payload);
    WHEN 'manage_normalized_pantry_location' THEN RETURN public.manage_normalized_pantry_location(p_household_id,p_operation_id,p_payload);
    WHEN 'register_normalized_purchase' THEN RETURN public.register_normalized_purchase(p_household_id,p_operation_id,p_payload);
    WHEN 'mutate_normalized_catalog_offer' THEN RETURN public.mutate_normalized_catalog_offer(p_household_id,p_operation_id,p_payload);
    WHEN 'correct_normalized_purchase_packages' THEN RETURN public.correct_normalized_purchase_packages(p_household_id,p_operation_id,p_payload);
    WHEN 'void_normalized_expense' THEN RETURN public.void_normalized_expense(p_household_id,p_operation_id,p_payload);
    WHEN 'adjust_normalized_closed_stock' THEN RETURN public.adjust_normalized_closed_stock(p_household_id,p_operation_id,p_payload);
    WHEN 'adjust_normalized_freezer_portion' THEN RETURN public.adjust_normalized_freezer_portion(p_household_id,p_operation_id,p_payload);
    WHEN 'create_normalized_freezer_batch' THEN RETURN public.create_normalized_freezer_batch(p_household_id,p_operation_id,p_payload);
    WHEN 'clear_normalized_freezer_batch' THEN RETURN public.clear_normalized_freezer_batch(p_household_id,p_operation_id,p_payload);
    WHEN 'edit_normalized_freezer_ingredient' THEN RETURN public.edit_normalized_freezer_ingredient(p_household_id,p_operation_id,p_payload);
    WHEN 'save_normalized_kitchen_layout' THEN RETURN public.save_normalized_kitchen_layout(p_household_id,p_operation_id,p_payload);
    WHEN 'save_normalized_kitchen_layout_with_locations' THEN RETURN public.save_normalized_kitchen_layout_with_locations(p_household_id,p_operation_id,p_payload);
    WHEN 'mutate_normalized_freezer_layout' THEN RETURN public.mutate_normalized_freezer_layout(p_household_id,p_operation_id,p_payload);
    WHEN 'transfer_normalized_freezer_portions' THEN RETURN public.transfer_normalized_freezer_portions(p_household_id,p_operation_id,p_payload);
    WHEN 'add_normalized_recipe_shortages' THEN RETURN public.add_normalized_recipe_shortages(p_household_id,p_operation_id,p_payload);
    WHEN 'add_promotion_to_shopping' THEN RETURN public.add_promotion_to_shopping(p_household_id,p_operation_id,p_payload);
    WHEN 'set_normalized_shopping_recommendations' THEN RETURN public.set_normalized_shopping_recommendations(p_household_id,p_operation_id,p_payload);
    WHEN 'set_normalized_shopping_suggestion_visibility' THEN RETURN public.set_normalized_shopping_suggestion_visibility(p_household_id,p_operation_id,p_payload);
    WHEN 'add_normalized_restock_shopping_item' THEN RETURN public.add_normalized_restock_shopping_item(p_household_id,p_operation_id,p_payload);
    WHEN 'mutate_normalized_restock_shopping_item' THEN RETURN public.mutate_normalized_restock_shopping_item(p_household_id,p_operation_id,p_payload);
    WHEN 'confirm_normalized_recipe_purchase' THEN RETURN public.confirm_normalized_recipe_purchase(p_household_id,p_operation_id,p_payload);
    ELSE RAISE EXCEPTION 'Unsupported membership workflow' USING ERRCODE='22023';
  END CASE;
END;
$$;

COMMIT;
