-- Only synthetic membership rows; storage object bytes are tested through
-- the genuine Storage API, not direct writes to provider metadata.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $test$
DECLARE
  owner_id uuid:=gen_random_uuid(); peer_id uuid:=gen_random_uuid();
  home uuid; invite text; owner_instance uuid; old_instance uuid; new_instance uuid;
  file_id uuid:=gen_random_uuid();
  old_path text; owner_path text;
  f oid:='squiroo_mutation.allow_scoped_recipe_upload(text)'::regprocedure;
BEGIN
  IF EXISTS(SELECT 1 FROM public.households) THEN RAISE EXCEPTION 'Isolated empty database required'; END IF;
  IF has_function_privilege('anon',f,'EXECUTE') OR has_function_privilege('service_role',f,'EXECUTE')
    OR NOT has_function_privilege('authenticated',f,'EXECUTE') THEN RAISE EXCEPTION 'Invalid attachment helper ACL'; END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
    AND policyname IN ('Scoped recipe upload requires exact membership','Scoped recipe objects cannot be overwritten') AND permissive='RESTRICTIVE')<>2 THEN
    RAISE EXCEPTION 'Missing restrictive Storage boundary';
  END IF;
  INSERT INTO auth.users(id,aud,role,email)
    SELECT u,'authenticated','authenticated',u||'@example.invalid' FROM unnest(ARRAY[owner_id,peer_id]) u;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  home:=public.create_normalized_household('Fictional attachment boundary home');
  invite:=public.get_household_invitation(home)->>'code';
  PERFORM set_config('request.jwt.claim.sub',peer_id::text,true);
  PERFORM public.join_household(invite);
  RESET ROLE;
  SELECT membership_id INTO owner_instance FROM public.household_members WHERE household_id=home AND user_id=owner_id;
  SELECT membership_id INTO old_instance FROM public.household_members WHERE household_id=home AND user_id=peer_id;
  old_path:=home||'/recipes/member-'||old_instance||'-'||file_id||'.pdf';
  owner_path:=home||'/recipes/member-'||owner_instance||'-'||file_id||'.pdf';
  SET LOCAL ROLE authenticated;
  IF NOT squiroo_mutation.allow_scoped_recipe_upload(old_path) OR squiroo_mutation.allow_scoped_recipe_upload(owner_path)
    OR squiroo_mutation.allow_scoped_recipe_upload(old_path||'/extra.pdf')
    OR squiroo_mutation.allow_scoped_recipe_upload(replace(old_path,'.pdf','.exe'))
    OR squiroo_mutation.allow_scoped_recipe_upload(replace(old_path,home::text,gen_random_uuid()::text))
    THEN RAISE EXCEPTION 'Path scope or validation failed'; END IF;
  RESET ROLE;
  DELETE FROM public.household_members WHERE household_id=home AND user_id=peer_id;
  SET LOCAL ROLE authenticated;
  PERFORM public.join_household(invite);
  RESET ROLE;
  SELECT membership_id INTO new_instance FROM public.household_members WHERE household_id=home AND user_id=peer_id;
  IF new_instance IS NULL OR new_instance=old_instance THEN RAISE EXCEPTION 'Rejoin reused instance'; END IF;
  SET LOCAL ROLE authenticated;
  IF squiroo_mutation.allow_scoped_recipe_upload(old_path)
    OR NOT squiroo_mutation.allow_scoped_recipe_upload(replace(old_path,old_instance::text,new_instance::text)) THEN
    RAISE EXCEPTION 'Retired instance accepted or current instance rejected';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  IF NOT squiroo_mutation.allow_scoped_recipe_upload(owner_path) THEN RAISE EXCEPTION 'Valid owner rejected'; END IF;
  RESET ROLE;
END
$test$;
ROLLBACK;
SELECT 'PASS: attachment membership boundary';
