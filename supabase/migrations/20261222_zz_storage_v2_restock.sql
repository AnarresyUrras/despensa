BEGIN;
CREATE OR REPLACE FUNCTION public._resolve_restock_after_refill()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 rule public.inventory_consumption_rules%ROWTYPE;
 as_of date := (statement_timestamp() AT TIME ZONE 'Europe/Berlin')::date;
 resolved_stock jsonb:=NEW.data;
 normalized_unit text;
BEGIN
 IF OLD.kind <> 'stock' OR NEW.kind <> 'stock' THEN RETURN NEW; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.inventory_restock_episodes e WHERE e.household_id=NEW.household_id
   AND e.stock_id=NEW.id AND e.resolved_on IS NULL) THEN RETURN NEW; END IF;
 IF public._inventory_number(NEW.data->'closed',9007199254740991,false)+public._inventory_number(NEW.data->'opened',9007199254740991,false)
   <= public._inventory_number(OLD.data->'closed',9007199254740991,false)+public._inventory_number(OLD.data->'opened',9007199254740991,false) THEN RETURN NEW; END IF;
 IF EXISTS (SELECT 1 FROM public.household_storage_contracts WHERE household_id=NEW.household_id AND version=2) THEN
   SELECT data->>'stockUnit' INTO normalized_unit FROM public.household_items
     WHERE household_id=NEW.household_id AND kind='product' AND id=NEW.data->>'productId';
   IF normalized_unit IS NULL THEN RAISE EXCEPTION 'Missing normalized stock unit' USING ERRCODE='22023'; END IF;
   resolved_stock:=NEW.data||jsonb_build_object('unit',normalized_unit);
 END IF;
 SELECT * INTO rule FROM public.inventory_consumption_rules r WHERE r.household_id=NEW.household_id AND r.stock_id=NEW.id;
 IF FOUND AND public._inventory_restock_reason(rule,resolved_stock,as_of) IS NULL THEN
   UPDATE public.inventory_restock_episodes SET resolved_on=greatest(as_of,last_evaluated_on),
     last_evaluated_on=greatest(as_of,last_evaluated_on)
     WHERE household_id=NEW.household_id AND stock_id=NEW.id AND resolved_on IS NULL;
 END IF;
 RETURN NEW;
END;
$$;
COMMIT;
