const units = new Set(['g', 'ml', 'pieces']);
const cents = value => Number.isSafeInteger(value) && value >= 0;
const invoiceAdjustments = new Set(['deposit-charge','deposit-return','delivery-fee']);
const identifier = value => typeof value === 'string' && value.trim().length > 0;

// A purchase line captures the package metadata at purchase time rather
// than depending on mutable product defaults. Global coupons belong to
// the purchase header, not to individual product price observations.
export function createPurchaseLine({
  id, description, productId = null, locationId = null,
  packageCount = null, packSize = null, packUnit = null,
  amountCents, onOffer = null, referenceAmountCents = null, invoiceAdjustment
}) {
  const adjustment = invoiceAdjustment !== undefined;
  const validAmount = adjustment && invoiceAdjustment === 'deposit-return' ? Number.isSafeInteger(amountCents) && amountCents <= 0 : cents(amountCents);
  if (!identifier(id) || !identifier(description) || !validAmount ||
      (adjustment && (!invoiceAdjustments.has(invoiceAdjustment) || productId !== null || onOffer !== null || referenceAmountCents !== null)) ||
      (onOffer !== null && typeof onOffer !== 'boolean') ||
      (referenceAmountCents !== null && !cents(referenceAmountCents))) {
    throw new TypeError('Invalid purchase line');
  }
  if (productId === null) {
    if ([locationId, packageCount, packSize, packUnit, referenceAmountCents].some(value => value !== null)) {
      throw new TypeError('Expense-only line cannot contain inventory metadata');
    }
  } else if (!identifier(productId) || !identifier(locationId) ||
      !Number.isSafeInteger(packageCount) || packageCount <= 0 ||
      !Number.isFinite(packSize) || packSize <= 0 || !units.has(packUnit) ||
      (packUnit === 'pieces' && !Number.isSafeInteger(packSize)) ||
      !Number.isFinite(packageCount * packSize) || packageCount * packSize > Number.MAX_SAFE_INTEGER) {
    throw new TypeError('Invalid product purchase quantity');
  }
  if (referenceAmountCents !== null && onOffer !== true) {
    throw new TypeError('Regular price snapshot requires a promotional purchase');
  }
  return {
    id, description: description.trim(), productId, locationId, packageCount, packSize, packUnit,
    amountCents, onOffer, referenceAmountCents,
    ...(adjustment ? { invoiceAdjustment } : {}),
    savingsCents: referenceAmountCents === null ? null : Math.max(0, referenceAmountCents - amountCents)
  };
}
