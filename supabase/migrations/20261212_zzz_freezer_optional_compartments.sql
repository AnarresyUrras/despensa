-- FREEZER-02 (#91): allow sparse grids; requires FREEZER-01 portion locations.
-- No data rewrite or change to locking, RLS or inventory references.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Change exactly one predicate in the installed FREEZER-01 guard. Fail closed
-- if its expected version is missing or the predicate does not match uniquely.
DO $migration$
DECLARE
  guard regprocedure := 'public._guard_freezer_layout_integrity()'::regprocedure;
  definition text;
  old_predicate constant text := 'jsonb_array_length(next_layout->''compartments'') <> levels_count * rows_count * columns_count';
  new_predicate constant text := 'jsonb_array_length(next_layout->''compartments'') > levels_count * rows_count * columns_count';
  changed text;
BEGIN
  definition := pg_get_functiondef(guard);
  IF strpos(definition, 'public._freezer_read_locations(NEW.data)') = 0
     OR strpos(definition, 'FOR NO KEY UPDATE NOWAIT') = 0
     OR strpos(definition, 'm.data->''portionLocations'' @>') = 0
     OR strpos(definition, old_predicate) = 0
     OR length(definition) - length(replace(definition, old_predicate, '')) <> length(old_predicate) THEN
    RAISE EXCEPTION 'Unexpected freezer integrity guard; review installed migration before continuing';
  END IF;
  changed := replace(definition, old_predicate, new_predicate);
  EXECUTE changed;
  IF strpos(pg_get_functiondef(guard), new_predicate) = 0 THEN
    RAISE EXCEPTION 'Sparse freezer predicate was not installed';
  END IF;
END;
$migration$;

COMMIT;
