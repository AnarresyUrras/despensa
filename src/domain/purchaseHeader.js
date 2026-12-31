import { createPurchaseLine } from './purchaseLines.js';

const cents = value => Number.isSafeInteger(value) && value >= 0;
const identifier = value => typeof value === 'string' && value.trim().length > 0;

// New purchases require explicit lines. Migrated expense-only headers
// are validated separately because their original receipts are unavailable.
export function createPurchaseHeader({
  id, date, store, description = '', retailerId, currency = 'EUR',
  totalCents, couponCents = 0, lines, invoice
}) {
  if (!identifier(id) || !identifier(date) || typeof store !== 'string' ||
      typeof description !== 'string' || currency !== 'EUR' ||
      (retailerId !== null && !identifier(retailerId)) ||
      !cents(totalCents) || !cents(couponCents) ||
      !Array.isArray(lines) || lines.length === 0) {
    throw new TypeError('Invalid purchase header');
  }
  const hasInvoice = invoice !== undefined;
  if (hasInvoice && (!invoice || typeof invoice !== 'object' || Object.keys(invoice).length !== 3 ||
      invoice.source !== 'rewe-delivery' || !cents(invoice.bonusCents) || !cents(invoice.cardCents) ||
      invoice.bonusCents + invoice.cardCents !== totalCents || !/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(id))) {
    throw new TypeError('Invalid delivery invoice payment');
  }
  const normalized = lines.map(createPurchaseLine);
  if (!hasInvoice && normalized.some(line => line.invoiceAdjustment)) throw new TypeError('Invoice adjustment requires invoice');
  const ids = new Set();
  let subtotalCents = 0;
  let knownSavingsCents = 0;
  for (const line of normalized) {
    if (ids.has(line.id)) throw new TypeError('Duplicate purchase line identity');
    ids.add(line.id);
    subtotalCents += line.amountCents;
    knownSavingsCents += line.savingsCents ?? 0;
    if (!Number.isSafeInteger(subtotalCents) || !cents(knownSavingsCents)) {
      throw new RangeError('Purchase amount exceeds safe integer range');
    }
  }
  if (couponCents > subtotalCents || subtotalCents - couponCents !== totalCents) {
    throw new TypeError('Purchase total does not reconcile');
  }
  return {
    id, date, store, description, retailerId, currency, totalCents,
    couponCents, lines: normalized, ...(hasInvoice ? { invoice: {source:invoice.source,bonusCents:invoice.bonusCents,cardCents:invoice.cardCents} } : {})
  };
}
