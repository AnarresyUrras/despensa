-- Rename or classify a frozen ingredient without modifying quantities or attachments.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.edit_normalized_freezer_ingredient(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := auth.uid();
  action_name constant text := 'edit_normalized_freezer_ingredient';
  mid text := p_payload->>'id';
  expected jsonb := p_payload->'expected';
  meal jsonb;
  request_data jsonb := jsonb_build_object('action',action_name,'payload',p_payload);
  prior public.inventory_operations%ROWTYPE;
  receipt jsonb;
  changes jsonb := p_payload->'changes';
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
    OR jsonb_typeof(p_payload->'id') IS DISTINCT FROM 'string' OR nullif(btrim(mid),'') IS NULL OR length(mid)>1024
    OR jsonb_typeof(expected) IS DISTINCT FROM 'object' OR expected->>'id' IS DISTINCT FROM mid
    OR p_payload-ARRAY['id','expected','changes']<>'{}'::jsonb
    OR expected->>'freezerItemType' IS DISTINCT FROM 'ingredient'
    OR jsonb_typeof(changes) IS DISTINCT FROM 'object' OR NOT changes ?& ARRAY['name','date','category','freezerItemType']
    OR changes-ARRAY['name','date','category','freezerItemType']<>'{}'::jsonb
    OR jsonb_typeof(changes->'name') IS DISTINCT FROM 'string' OR nullif(btrim(changes->>'name'),'') IS NULL
    OR length(changes->>'name')>300 OR jsonb_typeof(changes->'date') IS DISTINCT FROM 'string'
    OR changes->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR jsonb_typeof(changes->'category') IS DISTINCT FROM 'string' OR length(changes->>'category')>300
    OR jsonb_typeof(changes->'freezerItemType') IS DISTINCT FROM 'string' OR changes->>'freezerItemType' NOT IN ('meal','ingredient') THEN
    RAISE EXCEPTION 'Invalid freezer ingredient metadata' USING ERRCODE='22023';
  END IF;
  IF to_char((changes->>'date')::date,'YYYY-MM-DD')<>changes->>'date' THEN
    RAISE EXCEPTION 'Invalid freezer date' USING ERRCODE='22023';
  END IF;
  SELECT * INTO prior FROM public.inventory_operations WHERE household_id=p_household_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF prior.actor_id IS DISTINCT FROM actor OR prior.request IS DISTINCT FROM request_data OR prior.result IS NULL THEN
      RAISE EXCEPTION 'Operation conflict' USING ERRCODE='22023';
    END IF;
    RETURN prior.result||'{"replayed":true}'::jsonb;
  END IF;
  SELECT data INTO meal FROM public.household_items WHERE household_id=p_household_id AND id=mid AND kind='meal' FOR UPDATE;
  IF meal IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'Freezer entry changed; refresh the inventory' USING ERRCODE='PT409';
  END IF;
  INSERT INTO public.household_storage_v2_transactions VALUES(p_household_id,pg_current_xact_id());
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request)
    VALUES(p_household_id,p_operation_id,actor,request_data);
  UPDATE public.household_items SET data=meal||changes,client=NULL
    WHERE household_id=p_household_id AND id=mid AND kind='meal';
  receipt := jsonb_build_object('action',action_name,'replayed',false,'mealId',mid,
    'records',jsonb_build_array(jsonb_build_object('id',mid,'kind','meal')));
  SET CONSTRAINTS ALL IMMEDIATE;
  UPDATE public.inventory_operations SET result=receipt WHERE household_id=p_household_id AND operation_id=p_operation_id;
  DELETE FROM public.household_storage_v2_transactions WHERE household_id=p_household_id;
  RETURN receipt;
END;
$$;
REVOKE ALL ON FUNCTION public.edit_normalized_freezer_ingredient(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.edit_normalized_freezer_ingredient(uuid,uuid,jsonb) TO authenticated;
COMMIT;
