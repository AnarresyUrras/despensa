-- RECIPE-03 (#128): repair receipt workflow encoding.
-- Preserve authorization, business logic and existing records.

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $migration$
DECLARE
  workflow regprocedure :=
    'public.register_receipt_purchase(uuid,uuid,jsonb)'
    ::regprocedure;

  definition text := pg_get_functiondef(workflow);

BEGIN
  definition := replace(
    definition,
    'St' || chr(195) || chr(188) || 'ck',
    'St' || chr(252) || 'ck'
  );

  definition := replace(
    definition,
    'Gl' || chr(195) || chr(164) || 'ser',
    'Gl' || chr(228) || 'ser'
  );

  definition := replace(
    definition,
    chr(13) || chr(10),
    chr(10)
  );

  EXECUTE definition;

  definition := pg_get_functiondef(workflow);

  IF strpos(definition, 'St' || chr(252) || 'ck') = 0
     OR strpos(definition, 'Gl' || chr(228) || 'ser') = 0
     OR strpos(definition, chr(195)) > 0
     OR strpos(definition, chr(13)) > 0 THEN

    RAISE EXCEPTION
      'Receipt workflow encoding verification failed';

  END IF;

END;
$migration$;

COMMIT;

SELECT 'PASS: Receipt workflow encoding repaired' AS result;
