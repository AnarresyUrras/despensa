-- Fictional local restored database only; never a production read.
DO $guard$
BEGIN
  IF current_database() <> 'squiroo_backup_fictional_restore'
     OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN
    RAISE EXCEPTION 'Expected the disposable restored fictional database';
  END IF;
END;
$guard$;
DO $verify$
BEGIN
  IF (SELECT count(*) FROM auth.users) <> 2
     OR (SELECT count(*) FROM auth.identities) <> 2
     OR (SELECT count(*) FROM public.households) <> 2
     OR (SELECT count(*) FROM public.household_members) <> 2
     OR (SELECT count(*) FROM public.household_data) <> 2
     OR (SELECT count(*) FROM public.household_items) <> 2
     OR (SELECT count(*) FROM storage.buckets WHERE id='household-files' AND public IS FALSE) <> 1
     OR (SELECT count(*) FROM storage.objects) <> 1
     OR NOT EXISTS (
       SELECT 1 FROM public.household_items r JOIN storage.objects o ON o.name=r.data->>'pdfPath'
       WHERE r.id='fictional-recipe' AND r.data->>'name'='Fictional recipe'
         AND o.metadata->>'size'='13' AND o.bucket_id='household-files'
     ) THEN
    RAISE EXCEPTION 'Restored fixture counts, bucket or recipe reference differ';
  END IF;
END;
$verify$;
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
DO $owner$
BEGIN
  IF (SELECT count(*) FROM public.households) <> 1
     OR (SELECT count(*) FROM public.household_items) <> 1
     OR (SELECT count(*) FROM storage.objects) <> 1 THEN
    RAISE EXCEPTION 'Restored member access did not match fictional owner';
  END IF;
END;
$owner$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
DO $outsider$
BEGIN
  IF (SELECT count(*) FROM public.households) <> 1
     OR (SELECT count(*) FROM public.household_items) <> 1
     OR (SELECT count(*) FROM storage.objects) <> 0
     OR EXISTS (SELECT 1 FROM public.household_items WHERE id='fictional-recipe') THEN
    RAISE EXCEPTION 'Restored RLS exposed unrelated fictional household or attachment';
  END IF;
END;
$outsider$;
ROLLBACK;
SELECT 'PASS: fictional archive restored; core Auth-related rows, membership, recipe/object metadata and RLS match';
