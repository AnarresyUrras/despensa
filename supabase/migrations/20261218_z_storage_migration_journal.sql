-- Additive infrastructure only. No household is migrated or promoted.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.household_storage_migration_journal (
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  source_version integer NOT NULL CHECK (source_version = 1),
  target_version integer NOT NULL CHECK (target_version = 2),
  source_rows jsonb NOT NULL CHECK (jsonb_typeof(source_rows) = 'array'),
  target_rows jsonb NOT NULL CHECK (jsonb_typeof(target_rows) = 'array'),
  dependency_snapshot jsonb NOT NULL CHECK (jsonb_typeof(dependency_snapshot) = 'object'),
  mappings jsonb NOT NULL CHECK (jsonb_typeof(mappings) = 'object'),
  applied_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (household_id, target_version)
);

ALTER TABLE public.household_storage_migration_journal ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.household_storage_migration_journal FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
