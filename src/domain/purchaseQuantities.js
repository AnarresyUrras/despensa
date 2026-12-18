// Canonical purchase units are language neutral. The basis distinguishes a
// stock counting unit from physical pieces (e.g. a package of six pieces).
const STOCK_UNITS = new Set(['packages', 'cans', 'jars', 'bags', 'pieces', 'cartons']);
const PHYSICAL_UNITS = new Map([
  ['g', { base: 'g', factor: 1000 }], ['kg', { base: 'g', factor: 1000000 }],
  ['ml', { base: 'ml', factor: 1000 }], ['l', { base: 'ml', factor: 1000000 }],
  ['pieces', { base: 'pieces', factor: 1 }]
]);

export class PurchaseReviewRequired extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

export function requirePurchase(condition, reason) {
  if (!condition) throw new PurchaseReviewRequired(reason);
}

function positive(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

// Use integer milligrams, microlitres and physical pieces to keep partial
// allocation exact. Finer precision is unsupported, not silently rounded.
function atoms(quantity, factor) {
  requirePurchase(positive(quantity), 'invalid-quantity');
  const scaled = quantity * factor;
  const integer = Math.round(scaled);
  requirePurchase(Number.isSafeInteger(integer) && integer > 0 &&
    Math.abs(scaled - integer) <= 1e-7, 'unsupported-quantity-precision');
  return integer;
}

export function purchasePackage(product) {
  requirePurchase(STOCK_UNITS.has(product.stockUnit), 'stock-unit-required');
  if (product.packSize == null && product.packUnit == null) return { size: 1, base: null };
  const unit = PHYSICAL_UNITS.get(product.packUnit);
  requirePurchase(unit && unit.base === product.packUnit && positive(product.packSize), 'invalid-package-metadata');
  return { size: atoms(product.packSize, unit.factor), base: unit.base };
}

export function purchaseAmount(amount, product, pack) {
  requirePurchase(amount && positive(amount.quantity), 'invalid-quantity');
  if (amount.basis === 'stock') {
    requirePurchase(amount.unit === product.stockUnit && Number.isSafeInteger(amount.quantity), 'incompatible-stock-quantity');
    const total = amount.quantity * pack.size;
    requirePurchase(Number.isSafeInteger(total), 'quantity-overflow');
    return { total, step: pack.size };
  }
  requirePurchase(amount.basis === 'physical', 'invalid-quantity-basis');
  const unit = PHYSICAL_UNITS.get(amount.unit);
  requirePurchase(unit, 'unknown-physical-unit');
  requirePurchase(pack.base !== null, 'package-metadata-required');
  requirePurchase(unit.base === pack.base, 'incompatible-physical-unit');
  return { total: atoms(amount.quantity, unit.factor), step: 1 };
}

export function acquiredPackageCount(amount, product, pack) {
  const { total } = purchaseAmount(amount, product, pack);
  requirePurchase(total % pack.size === 0, 'not-whole-packages');
  return total / pack.size;
}

// Convert an integer budget back to the original requirement's unit.
export function remainingPurchaseAmount(total, amount, pack) {
  if (amount.basis === 'stock') return total / pack.size;
  return total / PHYSICAL_UNITS.get(amount.unit).factor;
}
