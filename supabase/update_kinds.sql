-- Vorratsmanager: neue Datentypen (Essensplan, Ausgaben, Wochenrezepte, Kategorien)
-- Auch ausführen, wenn eine frühere Version dieses Skripts schon lief (gefahrlos wiederholbar).
-- Im Supabase-SQL-Editor EINMAL ausführen, BEVOR die neue App-Version genutzt wird.

alter table public.household_items
  drop constraint if exists household_items_kind_check;

alter table public.household_items
  add constraint household_items_kind_check
  check (kind in ('stock','meal','log','catalog','shopping','plan','purchase','cook','cat'));
