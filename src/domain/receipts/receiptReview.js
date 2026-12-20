import { legacyLocationId } from '../legacyLocationSelection.js';
import { matchReceiptProduct } from './productMatcher.js';

const amountText = cents => cents === null ? '' : (cents / 100).toFixed(2).replace('.', ',');

export function createReceiptReview(receipt, catalog, locations = []) {
  return {
    retailer: receipt.retailer ?? '',
    date: receipt.date ?? '',
    total: amountText(receipt.totalCents),
    items: receipt.items.map((item, index) => {
      const { productId } = matchReceiptProduct(item, receipt.retailer, catalog);
      const product = catalog.find(entry => entry.id === productId);
      return {
        id: index,
        description: item.description,
        sourceDescription: item.description,
        kind: item.kind,
        amount: amountText(item.amountCents),
        quantity: item.quantity === null ? '' : String(item.quantity),
        unit: item.unit ?? '',
        productId: productId ?? '',
        destination: item.kind !== 'product' ? 'expense' : product ? 'existing' : '',
        locationId: legacyLocationId(locations, product?.defaultLocation),
        ...(item.quantityConflict ? { quantityConflict: { ...item.quantityConflict }, quantityConfirmed: false } : {})
      };
    })
  };
}

export function hasUnconfirmedQuantityConflicts(review) {
  return review.items.some(item => item.quantityConflict && item.quantityConfirmed !== true);
}

export function reviewAmount(value) {
  const text = value.trim();
  if (!/^-?\d+(?:[,.]\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.replace(/^-/, '').split(/[,.]/);
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? (text.startsWith('-') ? -cents : cents) : null;
}

export function reviewTotals(review) {
  const total = reviewAmount(review.total);
  const amounts = review.items.map(item => reviewAmount(item.amount));
  if (total === null || amounts.some(amount => amount === null)) {
    return { differenceCents: null, reconciled: false };
  }
  const sum = amounts.reduce((value, amount) => value + BigInt(amount), 0n);
  const difference = Number(BigInt(total) - sum);
  const differenceCents = Number.isSafeInteger(difference) ? difference : null;
  return { differenceCents, reconciled: amounts.length > 0 && differenceCents === 0 };
}
