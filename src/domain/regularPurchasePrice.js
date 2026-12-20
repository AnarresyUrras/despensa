/**
 * Calculate the regular unit price from purchase observations for one
 * product and retailer. Quantities must already use the same base unit
 * (kg, litre or individual item). Amounts are net integer cents.
 * Unknown promotion status is not evidence of a regular price.
 */
export function calculateRegularPurchasePrice(observations) {
  let totalCents = 0;
  let totalQuantity = 0;
  for (const observation of observations) {
    if (observation.onOffer !== false) continue;
    const { amountCents, quantity } = observation;
    if (!Number.isSafeInteger(amountCents) || amountCents < 0 ||
        !Number.isFinite(quantity) || quantity <= 0) {
      throw new TypeError('Invalid regular purchase observation');
    }
    totalCents += amountCents;
    totalQuantity += quantity;
    if (!Number.isSafeInteger(totalCents) || !Number.isFinite(totalQuantity)) {
      throw new RangeError('Purchase observation totals overflow');
    }
  }
  return totalQuantity === 0 ? null : totalCents / totalQuantity;
}
