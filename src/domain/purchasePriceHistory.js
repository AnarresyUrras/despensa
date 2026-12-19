import { createPurchasePriceObservation } from './purchasePriceObservation.js';
import { calculateRegularPurchasePrice } from './regularPurchasePrice.js';
import { createPurchaseLine } from './purchaseLines.js';

// Only confirmed regular purchases contribute. Global coupons are not
// allocated to lines, and historical expense headers contain no observations.
export function findRegularPurchasePrice(purchases, { productId, retailerId, packUnit }) {
  const units = { g: 'kg', ml: 'l', pieces: 'piece' };
  if (typeof productId !== 'string' || !productId.trim() || !Object.hasOwn(units, packUnit)) {
    throw new TypeError('Invalid price history query');
  }
  const observations = [];
  for (const purchase of purchases) {
    for (const line of purchase.lines ?? []) {
      if (line.productId !== productId || line.onOffer !== false || line.packUnit !== packUnit) continue;
      const observation = createPurchasePriceObservation({
        ...line, retailer: purchase.retailerId ?? 'unassigned'
      });
      observations.push({ ...observation, retailerId: purchase.retailerId ?? null });
    }
  }
  const local = retailerId == null ? [] : observations.filter(entry => entry.retailerId === retailerId);
  const selected = local.length ? local : observations;
  const unitPriceCents = calculateRegularPurchasePrice(selected);
  return unitPriceCents === null ? null : {
    unitPriceCents, unit: units[packUnit], scope: local.length ? 'retailer' : 'all-retailers'
  };
}

// Freeze the reference amount for this purchase; later history changes
// must not recalculate already persisted savings.
export function snapshotPurchaseSavings(purchases, retailerId, input) {
  const line = createPurchaseLine({ ...input, referenceAmountCents: null });
  if (line.productId === null || line.onOffer !== true) return line;
  const reference = findRegularPurchasePrice(purchases, {
    productId: line.productId, retailerId, packUnit: line.packUnit
  });
  if (!reference) return line;
  const quantity = line.packageCount * line.packSize / (line.packUnit === 'pieces' ? 1 : 1000);
  const referenceAmountCents = Math.round(reference.unitPriceCents * quantity);
  return createPurchaseLine({ ...line, referenceAmountCents });
}
