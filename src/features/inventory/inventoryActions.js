import { ensureLegacyStockFreezerCategory, stockPlacementFromForm } from '../../domain/stockFreezerPlacement.js';
import { num } from '../../utils/numbers.js';
import { normName } from '../../utils/names.js';
import { inventoryEditPayload } from '../../services/inventoryWorkflows.js';
import { defaultStock } from './stockRules.js';
import { consumeStockPackage } from './stockPackageRules.js';
import { normalizedManualStockForm } from './normalizedManualStockForm.js';
import { normalizedStockEditForm } from './normalizedStockEditForm.js';
import {
  stockPackageFromForm,
  stockPackageFormValues
} from './stockPackageForm.js';

export function createInventoryActions({
  supabase,
  dataRef,
  stockForm,
  setStockForm,
  setShowStockForm,
  setScanned,
  setMessage,
  editing,
  setEditing,
  runInventoryWorkflow,
  adjustInventory,
  update,
  logMove,
  formRetry
}) {

  const addStock = (e, consumptionRuleChange) => {
    e.preventDefault();

    if (!stockForm.name.trim()) return;
    if (consumptionRuleChange && !supabase) {
      setMessage('Automatischer Verbrauch benötigt einen verbundenen Cloud-Haushalt.');
      return false;
    }

    const onSaved = () => {
      setStockForm({ ...stockForm, name: '', closed: '1', opened: '0', expiry: '', min: '0', ean: '', packSize: '', packUnit: '', remainingPercent: '', ...(stockForm.consumptionDraft !== undefined ? { consumptionDraft: null } : {}) });
      setShowStockForm(false);
      setScanned(null);
      setMessage('Produkt erfolgreich gespeichert.');
    };

    if (supabase && dataRef.current.storageVersion === 2) {
      if (consumptionRuleChange) {
        setMessage('Automatischer Verbrauch kann noch nicht beim Anlegen hinzugefügt werden.');
        return false;
      }
      try {
        return runInventoryWorkflow('create_normalized_manual_stock',
          normalizedManualStockForm(stockForm, dataRef.current), onSaved);
      } catch (error) {
        setMessage(error.message);
        return false;
      }
    }

    let packageMetadata, placement;

    try {
      const { categories, freezerLayouts } = dataRef.current;
      placement = stockPlacementFromForm(stockForm, categories, freezerLayouts ?? []);
      packageMetadata = stockPackageFromForm(stockForm);
    } catch (error) {
      setMessage(error.message);
      return false;
    }

    const stock = {
      ...defaultStock(stockForm.name.trim(), placement.location),
      ...placement,
      ...packageMetadata,
      closed: Math.max(0, +stockForm.closed || 0), opened: Math.max(0, +stockForm.opened || 0),
      unit: stockForm.unit, expiry: stockForm.expiry, min: Math.max(0, +stockForm.min || 0), ean: stockForm.ean
    };
    if (supabase) return runInventoryWorkflow('create_stock', { stock, ...(consumptionRuleChange ? { consumptionRuleChange } : {}) }, onSaved);
    update(d => {
      if (stock.freezerBoxId) ensureLegacyStockFreezerCategory(d.categories);
      d.stock.push(stock);
      logMove(d, stock, 'in', stock.closed + stock.opened, 'Neues Produkt', 'stock');
    }, onSaved, formRetry('add-stock', stockForm));
  };

  const addCategory = requestedName => {
    const name = (typeof requestedName === 'string'
      ? requestedName : (prompt('Name des neuen Lagerorts (z. B. Schrank 3, Keller):') || '')).trim();
    if (!name) return;
    if (dataRef.current.categories.some(c => normName(c.name) === normName(name))) {
      setMessage('Diesen Lagerort gibt es schon.');
      return;
    }
    update(d => d.categories.push({ id: crypto.randomUUID(), name }));
  };

  const deleteCategory = c => {
    if (dataRef.current.stock.some(s => s.location === c.name)) {
      setMessage(`„${c.name}“ enthält noch Produkte. Verschiebe sie zuerst (Bearbeiten).`);
      return;
    }
    if (!confirm(`Lagerort „${c.name}“ löschen?`)) return;
    update(d => {
      d.categories = d.categories.filter(x => x.id !== c.id);
    });
  };

  const saveStock = (id, f, consumptionRuleChange) => {
    if (supabase && dataRef.current.storageVersion === 2) {
      if (editing?.id !== id) return false;
      try {
        return runInventoryWorkflow('edit_normalized_stock', normalizedStockEditForm(id, editing.observed, f), () => setEditing(null));
      } catch (error) {
        setMessage(error.message);
        return false;
      }
    }

    if (consumptionRuleChange && !supabase) {
      setMessage('Automatischer Verbrauch benötigt einen verbundenen Cloud-Haushalt.');
      return false;
    }
    const previous = supabase
      ? editing?.original
      : dataRef.current.stock.find(item => item.id === id);

    if (!previous || previous.id !== id) return false;

    let packageMetadata, placement;

    try {
      const { categories, freezerLayouts } = dataRef.current;
      placement = stockPlacementFromForm(f, categories, freezerLayouts ?? [], previous);
      const packageForm = {
        ...stockPackageFormValues(previous),
        ...f
      };

      packageMetadata = stockPackageFromForm(
        packageForm,
        previous
      );
    } catch (error) {
      setMessage(error.message);
      return false;
    }
    if (supabase) {
      const original = editing?.original;
      if (!original || original.id !== id) return false;
      const payload = inventoryEditPayload('stock', original, {
        name: f.name.trim() || original.name, ...placement,
        closed: Math.round(num(f.closed)), opened: Math.round(num(f.opened)), unit: f.unit,
        expiry: f.expiry, min: Math.round(num(f.min)), notes: f.notes,
        ...packageMetadata
      });
      if (consumptionRuleChange) payload.consumptionRuleChange = consumptionRuleChange;
      return runInventoryWorkflow('edit_inventory_item', payload, () => setEditing(null));
    }
    update(d => {
      const s = d.stock.find(x => x.id === id);
      if (!s) return;
      const before = s.closed + s.opened;

      s.name = f.name.trim() || s.name;
      if (placement.freezerBoxId) ensureLegacyStockFreezerCategory(d.categories);
      Object.assign(s, placement);
      s.closed = Math.round(num(f.closed));
      s.opened = Math.round(num(f.opened));
      s.unit = f.unit;
      s.expiry = f.expiry;
      s.min = Math.round(num(f.min));
      s.notes = f.notes;

      Object.assign(s, packageMetadata);

      const diff = s.closed + s.opened - before;
      if (diff !== 0) {
        logMove(d, s, diff > 0 ? 'in' : 'out', Math.abs(diff), 'Korrektur', 'stock');
      }
    }, () => setEditing(null), formRetry('edit-stock-' + id, f));
  };

  const consumeStock = (id, which) =>
    supabase ? adjustInventory(id, which, -1) : update(d => {
      const a = d.stock.find(s => s.id === id);
      if (a) {
        const next = consumeStockPackage(a, which);

        if (next === a) return;

        Object.assign(a, next);
        logMove(
          d, a, 'out', 1,
          which === 'opened' ? 'geöffnete Packung' : 'geschlossene Packung',
          'stock'
        );
      }
    });

  const deleteStock = x => {
    if (!confirm(`„${x.name}“ wirklich löschen?`)) return;
    // Retain stored attachments until a separate verified cleanup.
    if (supabase) return runInventoryWorkflow('delete_inventory_item', inventoryEditPayload('stock', x));
    update(d => {
      const s = d.stock.find(i => i.id === x.id);
      if (s && s.closed + s.opened > 0) {
        logMove(d, s, 'out', s.closed + s.opened, 'Produkt gelöscht', 'stock');
      }
      d.stock = d.stock.filter(i => i.id !== x.id);
    });
  };

  return {
    addStock,
    addCategory,
    deleteCategory,
    saveStock,
    consumeStock,
    deleteStock
  };
}
