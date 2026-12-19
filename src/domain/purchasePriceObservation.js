/**
 * Build a price observation from a historical purchase line.
 * Package metadata must be captured at purchase time, not read from
 * the current product definition.
 */
export function createPurchasePriceObservation({
  productId, retailer, packageCount, packSize, packUnit, amountCents, onOffer
}) {
  if (typeof productId !== 'string' || !productId.trim() ||
      typeof retailer !== 'string' || !retailer.trim() ||
      !Number.isSafeInteger(packageCount) || packageCount <= 0 ||
      !Number.isFinite(packSize) || packSize <= 0 ||
      !Number.isSafeInteger(amountCents) || amountCents < 0 ||
      typeof onOffer !== 'boolean') {
    throw new TypeError('Invalid purchase line');
  }

  const units = { g: 'kg', ml: 'l', pieces: 'piece' };
  if (!Object.hasOwn(units, packUnit) ||
      (packUnit === 'pieces' && !Number.isSafeInteger(packSize))) {
    throw new TypeError('Invalid package unit or size');
  }

  const physicalQuantity = packageCount * packSize;
  if (!Number.isFinite(physicalQuantity) ||
      physicalQuantity > Number.MAX_SAFE_INTEGER ||
      (packUnit === 'pieces' && !Number.isSafeInteger(physicalQuantity))) {
    throw new RangeError('Purchase quantity overflow');
  }

  return {
    productId,
    retailer: retailer.trim(),
    unit: units[packUnit],
    quantity: packUnit === 'pieces' ? physicalQuantity : physicalQuantity / 1000,
    amountCents,
    onOffer
  };
}
