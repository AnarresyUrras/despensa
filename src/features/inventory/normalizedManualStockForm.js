import { defaultTranslator } from '../../i18n/index.js';
import { translateStockUnitGerman } from '../../constants/stockUnitLabels.js';
import { effectiveLocationId } from '../../domain/legacyLocationSelection.js';
import { isManualStockPayload } from '../../domain/normalizedManualStock.js';
import { STOCK_FREEZER_OPTION, stockFreezerBox } from '../../domain/stockFreezerPlacement.js';
import { stockPackageFromForm } from './stockPackageForm.js';

const units = new Map(
  ['packages', 'cans', 'jars', 'bags', 'pieces', 'cartons'].map(unit => [translateStockUnitGerman(unit), unit])
);

export function normalizedManualStockForm(form, data, t = defaultTranslator.t) {
  const boxDestination = form.locationId === STOCK_FREEZER_OPTION;
  const freezer = boxDestination ? stockFreezerBox(data.freezerLayouts ?? [], form.freezerBoxId) : null;
  if (boxDestination && !freezer) throw new Error(t('inventory.validation.box'));
  const locationId = boxDestination ? null : effectiveLocationId(form.locationId, data.locations ?? []);
  if (!boxDestination && !data.locations?.some(location => location.id === locationId)) {
    throw new Error(t('inventory.validation.location'));
  }
  const pack = stockPackageFromForm(form, null, t);
  const payload = {
    ...pack, packUnit: pack.packUnit === 'Stk' ? 'pieces' : pack.packUnit,
    locationId, freezerLayoutId: freezer?.layout.id ?? null, freezerBoxId: freezer?.compartment.id ?? null,
    name: form.name.trim(), ean: (form.ean ?? '').trim(), stockUnit: units.get(form.unit),
    closed: Number(form.closed ?? 0), opened: Number(form.opened ?? 0), min: Number(form.min ?? 0),
    expiry: form.expiry ?? ''
  };
  if (!isManualStockPayload(payload)) throw new Error(t('inventory.validation.manual'));
  return payload;
}
