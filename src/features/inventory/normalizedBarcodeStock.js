import { isNormalizedLocationId, isManualStockPayload } from '../../domain/normalizedManualStock.js';
import { isExistingStockPayload } from '../../domain/normalizedExistingStock.js';
import { isNormalizedStockEdit, observeNormalizedStock } from '../../domain/normalizedStockEdit.js';
import { isReservedPantryLocationName } from '../../domain/pantryLocationRename.js';
import { stockPackageFromForm } from './stockPackageForm.js';

export function pantryBarcodeLocations(locations) {
  return locations.filter(location => isNormalizedLocationId(location.id) &&
    !isReservedPantryLocationName(location.customName ?? location.name));
}

export function findBarcodeProduct(data, barcode) {
  const match = data.products.filter(product => product.ean?.trim() === barcode);
  return match.length === 1 ? match[0] : null;
}

export function normalizedBarcodeStock(data, locationId, scanned, quantity, t) {
  if (!pantryBarcodeLocations(data.locations).some(location => location.id === locationId)) {
    throw new Error(t('inventory.validation.location'));
  }
  const closed = Number(quantity);
  if (!Number.isSafeInteger(closed) || closed < 1) throw new Error(t('inventory.scan.validQuantity'));

  const product = findBarcodeProduct(data, scanned.ean);
  if ((product?.id ?? null) !== scanned.productId) throw new Error(t('inventory.scan.productChanged'));
  const counts = { closed, opened: 0, openedRemaining: null, remainingEstimated: false, min: 0, expiry: '' };
  if (!product) {
    const { packSize, packUnit } = stockPackageFromForm({ ...scanned, opened: 0, remainingPercent: '' }, null, t);
    const payload = {
      ...counts, name: scanned.name.trim(), ean: scanned.ean, stockUnit: 'packages',
      packSize, packUnit: packUnit === 'Stk' ? 'pieces' : packUnit, locationId, freezerLayoutId: null, freezerBoxId: null
    };
    if (!isManualStockPayload(payload)) throw new Error(t('inventory.validation.manual'));
    return ['create_normalized_manual_stock', payload];
  }
  if (!product.stockUnit) throw new Error(t('inventory.scan.noPackageUnit'));

  const placements = data.stock.filter(stock => stock.productId === product.id && stock.locationId === locationId);
  if (placements.length > 1 || placements[0]?.freezerBoxId) throw new Error(t('inventory.scan.ambiguousPlacement'));
  if (!placements.length) {
    const payload = { ...counts, productId: product.id, locationId, stockUnit: product.stockUnit,
      packSize: product.packSize, packUnit: product.packUnit };
    if (!isExistingStockPayload(payload)) throw new Error(t('inventory.validation.manual'));
    return ['create_existing_normalized_stock', payload];
  }

  // The stock edit RPC compares the full observation, including its location,
  // before applying a change. A concurrent move must not redirect this scan.
  const stock = placements[0];
  const expected = observeNormalizedStock(data, stock);
  const { name, opened, openedRemaining, remainingEstimated, min, expiry, notes } = expected;
  const payload = {
    stockId: stock.id, mode: 'edit', expected,
    changes: { name, closed: expected.closed + closed, opened, openedRemaining, remainingEstimated, min, expiry, notes }
  };
  if (!isNormalizedStockEdit(payload)) throw new Error(t('inventory.validation.edit'));
  return ['edit_normalized_stock', payload];
}
