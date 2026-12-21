import { inventoryValidationText } from './inventoryLocale.js';
import { defaultTranslator } from '../../i18n/index.js';
import { ensureLegacyStockFreezerCategory, stockPlacementFromForm } from '../../domain/stockFreezerPlacement.js';
import { num } from '../../utils/numbers.js';
import { isReservedPantryLocationName, locationRenameError, renameLegacyPantryLocation } from '../../domain/pantryLocationRename.js';
import { pantryLocationDeleteError } from '../../domain/pantryLocationMutation.js';
import { selectNormalizedLocationOptions } from '../../domain/normalizedHousehold.js';
import { normName } from '../../utils/names.js';
import { inventoryEditPayload } from '../../services/inventoryWorkflows.js';
import { defaultStock } from './stockRules.js';
import { consumeStockPackage } from './stockPackageRules.js';
import { normalizedManualStockForm } from './normalizedManualStockForm.js';
import { normalizedStockEditForm } from './normalizedStockEditForm.js';
import { isNormalizedStockDeletion, observeNormalizedStock } from '../../domain/normalizedStockEdit.js';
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
  formRetry,
  onStockSaved,
  t = defaultTranslator.t
}) {

  const addStock = (e, consumptionRuleChange) => {
    e.preventDefault();

    if (!stockForm.name.trim()) return;
    if (consumptionRuleChange && !supabase) {
      setMessage(t('inventory.consumption.connectedHousehold'));
      return false;
    }

    const onSaved = () => {
      setStockForm({ ...stockForm, name: '', closed: '1', opened: '0', expiry: '', min: '0', ean: '', packSize: '', packUnit: '', remainingPercent: '', ...(stockForm.consumptionDraft !== undefined ? { consumptionDraft: null } : {}) });
      setShowStockForm(false);
      setScanned(null);
      setMessage(t('inventory.actions.productSaved'));
      onStockSaved?.();
    };

    if (supabase && dataRef.current.storageVersion === 2) {
      if (consumptionRuleChange) {
        setMessage(t('inventory.actions.consumptionOnCreate'));
        return false;
      }
      try {
        return runInventoryWorkflow('create_normalized_manual_stock',
          normalizedManualStockForm(stockForm, dataRef.current, t), onSaved);
      } catch (error) {
        setMessage(inventoryValidationText(error, t));
        return false;
      }
    }

    let packageMetadata, placement;

    try {
      const { categories, freezerLayouts } = dataRef.current;
      placement = stockPlacementFromForm(stockForm, categories, freezerLayouts ?? []);
      packageMetadata = stockPackageFromForm(stockForm, null, t);
    } catch (error) {
      setMessage(inventoryValidationText(error, t));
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
      ? requestedName : (prompt(t('inventory.actions.newLocationPrompt')) || '')).trim();
    if (!name) return;
    const current = dataRef.current;
    const normalized = current.storageVersion === 2;
    const locations = normalized ? selectNormalizedLocationOptions(current) : current.categories;
    if (locations.some(location => normName(location.name) === normName(name))) {
      setMessage(t('inventory.actions.duplicateLocation'));
      return false;
    }
    if (normalized) {
      if (isReservedPantryLocationName(name)) {
        setMessage(t('inventory.location.renameReserved'));
        return false;
      }
      return runInventoryWorkflow('manage_normalized_pantry_location', { mode: 'create', name },
        () => setMessage(t('inventory.location.created')));
    }
    return update(d => d.categories.push({ id: crypto.randomUUID(), name }));
  };

  const renameLocation = (request, onSaved) => {
    const current = dataRef.current;
    const normalized = current.storageVersion === 2;
    const locations = normalized ? selectNormalizedLocationOptions(current) : current.categories;
    const error = locationRenameError(locations, request, { legacy: !normalized });
    if (error) {
      setMessage(t(error));
      return false;
    }
    const saved = () => {
      setMessage(t('inventory.location.renameSaved'));
      onSaved?.();
    };
    if (supabase) {
      if (globalThis.navigator?.onLine === false) {
        setMessage(t('inventory.location.renameOnline'));
        return false;
      }
      return runInventoryWorkflow(normalized ? 'rename_normalized_pantry_location' : 'rename_pantry_location', request, saved);
    }
    // Local writes are synchronous and use the same confirmed-state coordinator.
    if (!renameLegacyPantryLocation(structuredClone(current), request)) {
      setMessage(t('inventory.location.renameFailed'));
      return false;
    }
    return update(data => { renameLegacyPantryLocation(data, request); }, saved);
  };

  const deleteCategory = c => {
    const current = dataRef.current;
    if (current.storageVersion === 2) {
      const currentLocation = selectNormalizedLocationOptions(current).find(location => location.id === c.id);
      if (!currentLocation || currentLocation.name !== c.name) {
        setMessage(t('inventory.location.renameChanged'));
        return false;
      }
      const error = pantryLocationDeleteError(current, currentLocation);
      if (error) {
        setMessage(t(error, { name: c.name }));
        return false;
      }
      if (!confirm(t('inventory.actions.deleteLocation', { name: c.name }))) return false;
      return runInventoryWorkflow('manage_normalized_pantry_location', {
        mode: 'delete', locationId: c.id, expectedName: c.name
      }, () => setMessage(t('inventory.location.deleted')));
    }
    if (current.stock.some(s => s.location === c.name)) {
      setMessage(t('inventory.actions.locationNotEmpty', { name: c.name }));
      return;
    }
    if (!confirm(t('inventory.actions.deleteLocation', { name: c.name }))) return;
    update(d => {
      d.categories = d.categories.filter(x => x.id !== c.id);
    });
  };

  const saveStock = (id, f, consumptionRuleChange) => {
    if (supabase && dataRef.current.storageVersion === 2) {
      if (editing?.id !== id) return false;
      try {
        return runInventoryWorkflow('edit_normalized_stock', normalizedStockEditForm(id, editing.observed, f, t), () => setEditing(null));
      } catch (error) {
        setMessage(inventoryValidationText(error, t));
        return false;
      }
    }

    if (consumptionRuleChange && !supabase) {
      setMessage(t('inventory.consumption.connectedHousehold'));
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
        previous,
        t
      );
    } catch (error) {
      setMessage(inventoryValidationText(error, t));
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

  const deleteStock = (x, hasConsumptionRule = false) => {
    const current = dataRef.current;
    if (supabase && current.storageVersion === 2) {
      const expected = observeNormalizedStock(current, current.stock.find(item => item.id === x.id));
      const request = { stockId: x.id, expected };
      if (!isNormalizedStockDeletion(request) ||
          ['productId', 'locationId', 'name', 'closed', 'opened'].some(key => x[key] !== expected[key]) ||
          (x.freezerBoxId || null) !== expected.freezerBoxId) {
        setMessage(t('inventory.actions.stockPlacementChanged'));
        return false;
      }
      if (hasConsumptionRule) {
        setMessage(t('inventory.actions.stockPlacementConsumption'));
        return false;
      }
      if (current.shopping.some(item => item.stockId === x.id && item.done !== true)) {
        setMessage(t('inventory.actions.stockPlacementShopping'));
        return false;
      }
      if (!confirm(t('inventory.actions.deleteStockPlacement', { name: x.name, location: x.location }))) return false;
      return runInventoryWorkflow('delete_normalized_stock', request, () => setMessage(t('inventory.actions.stockPlacementDeleted')));
    }
    if (!confirm(t('inventory.actions.deleteProduct', { name: x.name }))) return;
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
    renameLocation,
    deleteCategory,
    saveStock,
    consumeStock,
    deleteStock
  };
}
