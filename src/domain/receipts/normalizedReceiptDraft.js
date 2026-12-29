import { receiptValidationError } from './receiptValidationError.js';
import { canonicalPackageMeasure, receiptQuantityMatches } from '../packageMeasure.js';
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
    const reliable = item.kind === 'product' && !item.quantityConflict && receiptQuantityMatches(item);
    const measured = reliable && ['kg', 'g', 'l', 'ml'].includes(item.unit) ? canonicalPackageMeasure(item.quantity, item.unit) : null;
    const reliableQuantity = reliable && (!item.unit || item.unit === 'stk') && Number.isSafeInteger(item.quantity) ? String(item.quantity) : '';
    const receiptMeasured = measured ? { size: String(measured.size), unit: measured.unit } : null;
    lines.push({
      id: createId(), description: item.description ?? '', amount: money(item.amountCents),
      destination: item.kind === 'product' ? '' : 'expense',
      ...(item.kind === 'deposit' ? { receiptKind: 'deposit' } : {}),
      productId: '', locationId: '', packageCount: measured ? '1' : reliableQuantity, ...(reliableQuantity ? { receiptQuantity: reliableQuantity } : {}),
      packSize: receiptMeasured?.size ?? '', packUnit: receiptMeasured?.unit ?? '',
      ...(receiptMeasured ? { receiptMeasured, packMetadataSource: 'receipt' } : {}),
      stockUnit: 'packages', ean: '', onOffer: ''
    });
  }
  return {
    id: createId(), date: receipt.date ?? '', store: receipt.retailer ?? '',
    coupon: money(couponCents), expectedTotal: money(receipt.totalCents), lines, discounts
  };
}
