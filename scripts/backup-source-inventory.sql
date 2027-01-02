-- #324: read-only local logical-backup inventory. Run before and after
-- the copy, with writers quiesced. This contains private object identifiers;
-- output belongs ONLY in the protected backup directory, not CI or Git.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT jsonb_build_object(
  'schemaVersion', 1,
  'capturedAt', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
  'counts', jsonb_build_object(
    'users', (SELECT count(*) FROM auth.users),
    'identities', (SELECT count(*) FROM auth.identities),
    'households', (SELECT count(*) FROM public.households),
    'members', (SELECT count(*) FROM public.household_members),
    'legacyData', (SELECT count(*) FROM public.household_data),
    'items', (SELECT count(*) FROM public.household_items),
    'storageBuckets', (SELECT count(*) FROM storage.buckets),
    'storageObjects', (SELECT count(*) FROM storage.objects)
  ),
  'privateBucketPresent', EXISTS (
    SELECT 1 FROM storage.buckets WHERE id = 'household-files' AND public IS FALSE
  ),
  'objects', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'path', name,
      'bytes', CASE WHEN metadata->>'size' ~ '^[0-9]{1,15}$' THEN (metadata->>'size')::bigint END,
      'sourceId', id::text,
      'updatedAt', to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    ) ORDER BY name)
    FROM storage.objects WHERE bucket_id = 'household-files'
  ), '[]'::jsonb)
);
COMMIT;
