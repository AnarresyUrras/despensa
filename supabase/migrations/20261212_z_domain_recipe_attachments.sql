-- DOMAIN-01 (#70): recipe attachment references, using durable Storage uploads.
-- Requires master data migration. Does not upload, delete, or migrate existing files.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.save_domain_master_data(p_household_id uuid,p_operation_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
  actor uuid := auth.uid();
  domain_state public.household_domain_versions%ROWTYPE;
  previous public.inventory_operations%ROWTYPE;
  current_item public.household_items%ROWTYPE;
  request_data jsonb;
  item_kind text;
  target_id text;
  creating boolean;
  edits jsonb;
  allowed text[];
  key_name text;
  attachment_path text;
  attachment_mime text;
  attachment_size text;
  ingredient jsonb;
  linked_product jsonb;
  next_data jsonb;
  records jsonb;
  changed record;
  receipt jsonb;
BEGIN
  IF actor IS NULL OR p_household_id IS NULL THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_members m WHERE m.household_id=p_household_id AND m.user_id=actor FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household membership required' USING ERRCODE='42501'; END IF;
  IF p_operation_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR p_payload->'domainVersion' IS DISTINCT FROM '2'::jsonb
    OR NOT (p_payload ?& ARRAY['domainVersion','kind','id','expected','changes'])
    OR p_payload-ARRAY['domainVersion','kind','id','expected','changes']<>'{}'::jsonb
    OR jsonb_typeof(p_payload->'kind') IS DISTINCT FROM 'string'
    OR p_payload->>'kind' NOT IN ('product','recipe')
    OR jsonb_typeof(p_payload->'id') NOT IN ('string','null')
    OR jsonb_typeof(p_payload->'changes') IS DISTINCT FROM 'object'
    OR p_payload->'changes'='{}'::jsonb THEN
    RAISE EXCEPTION 'Invalid master data payload' USING ERRCODE='22023';
  END IF;
  item_kind := p_payload->>'kind';
  creating := p_payload->'id'='null'::jsonb;
  target_id := CASE WHEN creating THEN item_kind||':'||p_operation_id::text ELSE p_payload->>'id' END;
  edits := p_payload->'changes';
  allowed := CASE WHEN item_kind='product' THEN ARRAY['name','unit','min','ean'] ELSE ARRAY['name','category','recipeText','recipeUrl','ingredients'] END;
  IF btrim(target_id)='' OR btrim(target_id)<>target_id OR edits-(allowed||CASE WHEN item_kind='recipe' THEN ARRAY['photoPath','pdfPath'] ELSE ARRAY[]::text[] END)<>'{}'::jsonb
    OR (creating AND (p_payload->'expected'<>'null'::jsonb OR NOT (edits ?& allowed)))
    OR (NOT creating AND (jsonb_typeof(p_payload->'expected') IS DISTINCT FROM 'object' OR p_payload->'expected'->>'id' IS DISTINCT FROM target_id)) THEN
    RAISE EXCEPTION 'Invalid master data fields or precondition' USING ERRCODE='22023';
  END IF;
  IF edits ? 'name' AND (jsonb_typeof(edits->'name') IS DISTINCT FROM 'string' OR btrim(edits->>'name')='' OR btrim(edits->>'name')<>edits->>'name') THEN
    RAISE EXCEPTION 'Invalid name' USING ERRCODE='22023';
  END IF;
  FOREACH key_name IN ARRAY ARRAY['ean','category','recipeText','recipeUrl'] LOOP
    IF edits ? key_name AND jsonb_typeof(edits->key_name) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'Invalid text field' USING ERRCODE='22023'; END IF;
  END LOOP;
  IF edits ? 'recipeUrl' AND edits->>'recipeUrl'<>'' AND edits->>'recipeUrl' !~* '^https?://[^[:space:]]+$' THEN RAISE EXCEPTION 'Invalid recipe URL' USING ERRCODE='22023'; END IF;
  IF edits ? 'min' THEN PERFORM public._inventory_number(edits->'min',9007199254740991,true); END IF;
  IF edits ? 'unit' AND (jsonb_typeof(edits->'unit') IS DISTINCT FROM 'string' OR public._domain_cooking_unit(edits->>'unit') NOT IN ('Packungen','Dosen','Gläser','Beutel','Stück','Kartons')) THEN RAISE EXCEPTION 'Invalid product unit' USING ERRCODE='22023'; END IF;
  IF edits ? 'ingredients' AND jsonb_typeof(edits->'ingredients') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid ingredients' USING ERRCODE='22023'; END IF;
  request_data := jsonb_build_object('action','save_domain_master_data','payload',p_payload);
  SELECT * INTO domain_state FROM public.household_domain_versions v WHERE v.household_id=p_household_id FOR UPDATE NOWAIT;
  IF NOT FOUND OR domain_state.domain_version<>2 OR domain_state.migration_txid IS NOT NULL OR domain_state.cooking_txid IS NOT NULL THEN RAISE EXCEPTION 'Master data requires domain version 2' USING ERRCODE='55000'; END IF;
  SELECT * INTO previous FROM public.inventory_operations o WHERE o.household_id=p_household_id AND o.operation_id=p_operation_id;
  IF FOUND THEN
    IF previous.actor_id IS DISTINCT FROM actor OR previous.request IS DISTINCT FROM request_data THEN RAISE EXCEPTION 'Operation ID already used with different input' USING ERRCODE='22023'; END IF;
    IF previous.result IS NULL OR previous.result='null'::jsonb THEN RAISE EXCEPTION 'Operation result missing' USING ERRCODE='55000'; END IF;
    RETURN previous.result||'{"replayed":true}'::jsonb;
  END IF;
  PERFORM 1 FROM public.households h WHERE h.id=p_household_id FOR NO KEY UPDATE NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household not found' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.household_items i WHERE i.household_id=p_household_id ORDER BY i.id COLLATE "C" FOR UPDATE NOWAIT;
  SELECT * INTO current_item FROM public.household_items i WHERE i.household_id=p_household_id AND i.id=target_id;
  IF creating THEN
    IF FOUND THEN RAISE EXCEPTION 'Record already exists' USING ERRCODE='PT409'; END IF;
    next_data := edits||jsonb_build_object('id',target_id);
    IF item_kind='recipe' THEN next_data := '{"photoPath":"","pdfPath":""}'::jsonb||next_data; END IF;
  ELSE
    IF NOT FOUND OR current_item.kind IS DISTINCT FROM item_kind OR current_item.data IS DISTINCT FROM p_payload->'expected' THEN RAISE EXCEPTION 'Record changed; review edit' USING ERRCODE='PT409'; END IF;
    IF edits ? 'unit' AND edits->'unit' IS DISTINCT FROM current_item.data->'unit' THEN RAISE EXCEPTION 'Changing counting units is unsupported' USING ERRCODE='22023'; END IF;
    next_data := current_item.data||edits;
  END IF;
  -- Only newly selected references are checked. Historical paths remain intact
  -- unless the user explicitly replaces or removes them.
  FOREACH key_name IN ARRAY ARRAY['photoPath','pdfPath'] LOOP
    IF NOT (edits ? key_name) THEN CONTINUE; END IF;
    IF jsonb_typeof(edits->key_name) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'Invalid attachment reference' USING ERRCODE='22023'; END IF;
    attachment_path := edits->>key_name;
    IF attachment_path='' THEN CONTINUE; END IF;
    IF attachment_path !~ ('^'||p_household_id::text||'/recipes/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]'||CASE WHEN key_name='photoPath' THEN '(jpg|png|webp)' ELSE 'pdf' END||'$') THEN
      RAISE EXCEPTION 'Invalid attachment path' USING ERRCODE='22023';
    END IF;
    SELECT o.metadata->>'mimetype',o.metadata->>'size' INTO attachment_mime,attachment_size
      FROM storage.objects o WHERE o.bucket_id='household-files' AND o.name=attachment_path FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Attachment not found' USING ERRCODE='PT409'; END IF;
    IF attachment_mime IS DISTINCT FROM (CASE split_part(attachment_path,'.',2)
        WHEN 'jpg' THEN 'image/jpeg' WHEN 'png' THEN 'image/png' WHEN 'webp' THEN 'image/webp' WHEN 'pdf' THEN 'application/pdf' END)
      OR attachment_size IS NULL OR attachment_size !~ '^[0-9]{1,7}$' THEN
      RAISE EXCEPTION 'Invalid attachment metadata' USING ERRCODE='22023';
    END IF;
    IF attachment_size::numeric NOT BETWEEN 1 AND 5242880 THEN RAISE EXCEPTION 'Invalid attachment size' USING ERRCODE='22023'; END IF;
  END LOOP;
  IF edits ? 'ingredients' THEN
    FOR ingredient IN SELECT value FROM jsonb_array_elements(edits->'ingredients') LOOP
      IF jsonb_typeof(ingredient) IS DISTINCT FROM 'object' OR NOT (ingredient ?& ARRAY['productId','name','qty']) OR ingredient ? 'stockId'
        OR jsonb_typeof(ingredient->'name') IS DISTINCT FROM 'string' OR btrim(ingredient->>'name')='' OR btrim(ingredient->>'name')<>ingredient->>'name'
        OR jsonb_typeof(ingredient->'productId') NOT IN ('string','null')
        OR (ingredient ? 'unit' AND jsonb_typeof(ingredient->'unit') NOT IN ('string','null')) THEN RAISE EXCEPTION 'Invalid ingredient' USING ERRCODE='22023'; END IF;
      IF public._inventory_number(ingredient->'qty',9007199254740991,true)=0 THEN RAISE EXCEPTION 'Empty ingredient quantity' USING ERRCODE='22023'; END IF;
      IF ingredient->'productId'<>'null'::jsonb THEN
        SELECT i.data INTO linked_product FROM public.household_items i WHERE i.household_id=p_household_id AND i.kind='product' AND i.id=ingredient->>'productId';
        IF NOT FOUND THEN RAISE EXCEPTION 'Ingredient product not found' USING ERRCODE='PT409'; END IF;
        IF public._domain_cooking_unit(linked_product->>'unit') IS DISTINCT FROM public._domain_cooking_unit(coalesce(ingredient->>'unit',linked_product->>'unit')) THEN RAISE EXCEPTION 'Incompatible ingredient unit' USING ERRCODE='22023'; END IF;
      END IF;
    END LOOP;
  END IF;
  INSERT INTO public.inventory_operations(household_id,operation_id,actor_id,request) VALUES(p_household_id,p_operation_id,actor,request_data);
  UPDATE public.household_domain_versions SET cooking_txid=pg_current_xact_id() WHERE household_id=p_household_id;
  IF creating THEN INSERT INTO public.household_items(household_id,id,kind,data,client) VALUES(p_household_id,target_id,item_kind,next_data,NULL);
  ELSE UPDATE public.household_items i SET data=next_data,client=NULL WHERE i.household_id=p_household_id AND i.id=target_id; END IF;
  records := jsonb_build_array(jsonb_build_object('id',target_id,'kind',item_kind));
  FOR changed IN WITH requirements AS MATERIALIZED (
    SELECT * FROM public._domain_v2_shopping_requirements(p_household_id,(clock_timestamp() AT TIME ZONE 'Europe/Berlin')::date)
  ) UPDATE public.household_items i SET data=jsonb_set(i.data,'{invalidated}','true'::jsonb),client=NULL
    WHERE i.household_id=p_household_id AND i.kind='shopping' AND public._is_automatic_shopping_decision(i.data)
      AND i.data->'invalidated' IS DISTINCT FROM 'true'::jsonb
      AND NOT EXISTS (SELECT 1 FROM requirements r WHERE r.requirement_id=coalesce(i.data->>'checkedFor',i.data->>'id')
        AND public._shopping_number(i.data->'qty',0)>=r.quantity AND i.data->>'unit' IS NOT DISTINCT FROM r.unit_name
        AND NOT EXISTS (SELECT 1 FROM public.household_items d WHERE d.household_id=p_household_id AND d.kind='shopping'
          AND d.id='dismiss:'||r.requirement_id AND d.data->>'dismissalFor'=r.requirement_id
          AND public._shopping_number(d.data->'dismissedUntil',0)>extract(epoch FROM statement_timestamp())*1000))
    RETURNING i.id LOOP
      records := records||jsonb_build_array(jsonb_build_object('id',changed.id,'kind','shopping'));
  END LOOP;
  receipt := jsonb_build_object('action','save_domain_master_data','domainVersion',2,'replayed',false,'records',records);
  UPDATE public.inventory_operations o SET result=receipt WHERE o.household_id=p_household_id AND o.operation_id=p_operation_id;
  UPDATE public.household_domain_versions SET cooking_txid=NULL WHERE household_id=p_household_id;
  RETURN receipt;
END;
$function$;
REVOKE ALL ON FUNCTION public.save_domain_master_data(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.save_domain_master_data(uuid,uuid,jsonb) TO authenticated;
COMMIT;
