BEGIN;
-- Notification causes are projected from household data; only personal
-- preferences and acknowledgements are persisted. Membership deletion cascades.
CREATE TABLE public.notification_preferences (
  household_id uuid NOT NULL,
  user_id uuid NOT NULL,
  expiry_days integer NOT NULL DEFAULT 14 CHECK (expiry_days BETWEEN 0 AND 90),
  freezer_days integer NOT NULL DEFAULT 180 CHECK (freezer_days BETWEEN 1 AND 730),
  offer_days integer NOT NULL DEFAULT 30 CHECK (offer_days BETWEEN 1 AND 365),
  expiry boolean NOT NULL DEFAULT true,
  freezer boolean NOT NULL DEFAULT true,
  low boolean NOT NULL DEFAULT true,
  restock boolean NOT NULL DEFAULT true,
  offer boolean NOT NULL DEFAULT true,
  PRIMARY KEY (household_id, user_id),
  FOREIGN KEY (household_id, user_id) REFERENCES public.household_members(household_id, user_id) ON DELETE CASCADE
);

CREATE TABLE public.notification_personal_state (
  household_id uuid NOT NULL,
  user_id uuid NOT NULL,
  notification_key text NOT NULL CHECK (length(notification_key) BETWEEN 1 AND 1000),
  status text NOT NULL CHECK (status IN ('unread', 'read', 'dismissed', 'snoozed')),
  changed_at timestamptz NOT NULL DEFAULT now(),
  snoozed_until timestamptz,
  CHECK ((status = 'snoozed') = (snoozed_until IS NOT NULL)),
  PRIMARY KEY (household_id, user_id, notification_key),
  FOREIGN KEY (household_id, user_id) REFERENCES public.household_members(household_id, user_id) ON DELETE CASCADE
);

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_personal_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notification_preferences, public.notification_personal_state FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notification_preferences, public.notification_personal_state TO authenticated;

CREATE POLICY personal_notification_preferences ON public.notification_preferences FOR ALL TO authenticated
USING (user_id = (select auth.uid()) AND EXISTS (
  SELECT 1 FROM public.household_members m WHERE m.household_id = notification_preferences.household_id AND m.user_id = (select auth.uid())
))
WITH CHECK (user_id = (select auth.uid()) AND EXISTS (
  SELECT 1 FROM public.household_members m WHERE m.household_id = notification_preferences.household_id AND m.user_id = (select auth.uid())
));

CREATE POLICY personal_notification_state ON public.notification_personal_state FOR ALL TO authenticated
USING (user_id = (select auth.uid()) AND EXISTS (
  SELECT 1 FROM public.household_members m WHERE m.household_id = notification_personal_state.household_id AND m.user_id = (select auth.uid())
))
WITH CHECK (user_id = (select auth.uid()) AND EXISTS (
  SELECT 1 FROM public.household_members m WHERE m.household_id = notification_personal_state.household_id AND m.user_id = (select auth.uid())
));

COMMIT;
