import { legacyLocationName } from '../legacyLocationSelection.js';
import { hasUnconfirmedQuantityConflicts, reviewAmount, reviewTotals } from './receiptReview.js';

const kinds = new Set(['product', 'deposit', 'discount', 'return', 'other']);
const units = new Map([
  ['stk', 'Stück'], ['stück', 'Stück'], ['packungen', 'Packungen'],
  ['dosen', 'Dosen'], ['gläser', 'Gläser'], ['beutel', 'Beutel'],
  ['kartons', 'Kartons'], ['kg', 'kg'], ['g', 'g'], ['l', 'l'], ['ml', 'ml']
]);
const measuredUnits = new Set(['kg', 'g', 'l', 'ml']);

function requiredText(value, message) {
  if (typeof value !== 'string' || !value.trim()) throw new RangeError(message);
  return value.trim();
}

function confirmedQuantity(value, rawUnit) {
  const unit = units.get(requiredText(rawUnit, 'Bitte Einheit angeben.').toLowerCase());
  const text = requiredText(value, 'Bitte Menge angeben.');
  const quantity = Number(text.replace(',', '.'));
  if (!unit || !/^\d+(?:[,.]\d{1,3})?$/.test(text) || !Number.isFinite(quantity) ||
      quantity <= 0 || quantity > Number.MAX_SAFE_INTEGER / 1000 ||
      (!measuredUnits.has(unit) && !Number.isInteger(quantity))) {
    throw new RangeError('Bitte Menge und Einheit prüfen.');
  }
  return { quantity, unit };
}

// Convert a reviewed draft into a JSON-only purchase input. No writes or generated IDs.
export function prepareReceiptPurchase(review, catalog, locations) {
  const retailer = requiredText(review.retailer, 'Bitte Supermarkt angeben.');
  const date = requiredText(review.date, 'Bitte Datum angeben.');
  const parsedDate = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== date || date.startsWith('0000-')) {
    throw new RangeError('Bitte Datum prüfen.');
  }
  if (hasUnconfirmedQuantityConflicts(review)) throw new RangeError('Bitte Positionen mit Mengenabweichungen prüfen.');
  if (!reviewTotals(review).reconciled) throw new RangeError('Bitte Kassenbonsumme prüfen.');

  const items = review.items.map(item => {
    const description = requiredText(item.description, 'Bitte Bezeichnung angeben.');
    const amountCents = reviewAmount(item.amount);
    if (!kinds.has(item.kind) || amountCents === null || (item.kind === 'product' && amountCents < 0)) {
      throw new RangeError('Bitte Position und Betrag prüfen.');
    }
    const base = {
      description,
      sourceDescription: typeof item.sourceDescription === 'string' ? item.sourceDescription.trim() : '',
      kind: item.kind,
      amountCents,
      destination: item.destination
    };
    if (item.destination === 'expense') return base;
    if (item.kind !== 'product' || !['existing', 'new'].includes(item.destination)) {
      throw new RangeError('Bitte Produkt zuordnen.');
    }
    // The existing receipt RPC still accepts a legacy location name.
    const location = legacyLocationName(locations, item.locationId);
    const quantity = confirmedQuantity(item.quantity, item.unit);
    if (item.destination === 'new') return { ...base, ...quantity, location };
    if (!catalog.some(product => product.id === item.productId)) {
      throw new RangeError('Das zugeordnete Produkt ist nicht mehr verfügbar.');
    }
    return { ...base, productId: item.productId, ...quantity, location };
  });
  return { retailer, date, totalCents: reviewAmount(review.total), items };
}
