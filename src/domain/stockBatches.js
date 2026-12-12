import { STOCK_UNITS } from '../constants/units.js';
import { optionalDate, requireCount, requireId } from './batchValidation.js';

// Only aliases with identical counting semantics are compatible. Catalog
// mass and volume units cannot be converted to package counts here.
const UNIT_ALIASES = new Map([
  ['paquetes', 'Packungen'], ['latas', 'Dosen'], ['tarros', 'Gläser'],
  ['bolsas', 'Beutel'], ['unidades', 'Stück'], ['ud', 'Stück'],
  ['Stk', 'Stück'], ['cajas', 'Kartons']
]);

function canonicalStockUnit(unit) {
  const canonical = UNIT_ALIASES.get(unit) ?? unit;
  if (!STOCK_UNITS.includes(canonical)) throw new RangeError('Unsupported stock unit');
  return canonical;
}

export function requireCompatibleStockUnit(productUnit, requestedUnit) {
  const canonical = canonicalStockUnit(productUnit);
  if (canonical !== canonicalStockUnit(requestedUnit)) {
    throw new RangeError('Incompatible stock units');
  }
  return canonical;
}

function storageMetadata({ expiry, location, notes = '' }) {
  if (location != null && location !== '' &&
      (typeof location !== 'string' || !location.trim())) {
    throw new TypeError('Invalid storage location');
  }
  if (typeof notes !== 'string') throw new TypeError('Invalid stock notes');
  return { location: location || null, expiry: optionalDate(expiry), notes };
}

function stockTotal(closed, opened) {
  requireCount(closed);
  requireCount(opened);
  const total = closed + opened;
  if (!Number.isSafeInteger(total)) throw new RangeError('Invalid total quantity');
  return total;
}

export function createStockBatch({ id, productId, closed, opened, ...metadata }) {
  requireId(id);
  requireId(productId);
  if (id === productId) throw new RangeError('Batch ID collides with product ID');
  if (stockTotal(closed, opened) === 0) throw new RangeError('Invalid total quantity');
  return { id, productId, closed, opened, ...storageMetadata(metadata) };
}

// This is a per-record conversion, not the migration itself. The caller must
// preserve the source snapshot, check household-wide IDs and record mappings.
export function convertLegacyStock(stock, batchId) {
  const {
    id, closed, opened, expiry, location, notes,
    unit, min = 0, ...metadata
  } = structuredClone(stock);
  const productId = requireId(Number.isSafeInteger(id) ? String(id) : id);
  const total = stockTotal(closed, opened);
  const product = {
    ...metadata, id: productId, unit: canonicalStockUnit(unit), min: requireCount(min)
  };
  const physicalMetadata = storageMetadata({ expiry, location, notes });
  const batch = total === 0 ? null : createStockBatch({
    id: batchId, productId, closed, opened, ...physicalMetadata
  });
  // Empty records can still hold location, date or notes. The migration
  // ledger must retain these rather than fabricate an inventory batch.
  return { product, batch, unallocatedMetadata: batch ? null : physicalMetadata };
}
