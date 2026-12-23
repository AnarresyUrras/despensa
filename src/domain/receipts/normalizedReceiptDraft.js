import { receiptValidationError } from './receiptValidationError.js';
// OCR is evidence, not an inventory mutation. Every product association
// and package quantity must be explicitly reviewed in the shared form.
const money = cents => Number.isSafeInteger(cents) ? (cents / 100).toFixed(2) : '';

export function createNormalizedReceiptDraft(receipt, createId = () => crypto.randomUUID()) {
  const lines = [];
  let couponCents = 0;
  const discounts = [];
  for (const item of receipt.items) {
    if (item.kind === 'discount' && Number.isSafeInteger(item.amountCents) && item.amountCents < 0) {
      // Only explicitly identified global coupons may be classified automatically.
      // Item discounts require a reviewed net line amount and offer status.
      if (!/^(?:coupon|gutschein|gesamtgutschein|warenkorbrabatt)$/i.test(item.description?.trim() ?? '')) {
        discounts.push({ id: createId(), description: item.description ?? '', amount: money(-item.amountCents) });
        continue;
      }
      couponCents += -item.amountCents;
      continue;
    }
    // Negative returns and ambiguous adjustments cannot silently become expenses.
    if (item.kind === 'return' || item.amountCents < 0) {
      throw receiptValidationError('unsupportedReturn', 'Retouren oder nicht zugeordnete Rabatte müssen separat geprüft werden.');
    }
    const reliableQuantity = item.kind === 'product' && !item.quantityConflict && !item.unit &&
      Number.isSafeInteger(item.quantity) && item.quantity > 0 && Number.isSafeInteger(item.unitPriceCents) &&
      item.unitPriceCents * item.quantity === item.amountCents ? String(item.quantity) : '';
    lines.push({
      id: createId(), description: item.description ?? '', amount: money(item.amountCents),
      destination: item.kind === 'product' ? '' : 'expense',
      ...(item.kind === 'deposit' ? { receiptKind: 'deposit' } : {}),
      productId: '', locationId: '', packageCount: reliableQuantity, ...(reliableQuantity ? { receiptQuantity: reliableQuantity } : {}), packSize: '', packUnit: '',
      stockUnit: 'packages', ean: '', onOffer: ''
    });
  }
  return {
    id: createId(), date: receipt.date ?? '', store: receipt.retailer ?? '',
    coupon: money(couponCents), expectedTotal: money(receipt.totalCents), lines, discounts
  };
}
