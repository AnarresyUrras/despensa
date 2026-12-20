import { receiptValidationError } from './receiptValidationError.js';
import { createReceiptReview } from './receiptReview.js';
import { prepareReceiptPurchase } from './receiptPurchase.js';
import { projectShoppingState, selectShoppingItems } from '../../features/shopping/shoppingRequirements.js';
import { canReviewShoppingPurchase, prepareReviewedShoppingPurchase, prepareReviewedStockCredit, shoppingPurchaseExpectation, shoppingStockSelection } from '../reviewedShoppingPurchase.js';

const normalized = name => name.trim().replace(/\s+/g, ' ').toLowerCase();
const unique = entries => entries.length === 1 ? entries[0] : null;

export function eligibleReceiptShopping(data) {
  return selectShoppingItems(projectShoppingState(data)).filter(canReviewShoppingPurchase);
}

export function newReceiptStockTarget(name) {
  return { stockId: null, name, locationId: '', unit: 'Packungen', packSize: '', packUnit: '', expiry: '' };
}

// Exact, unique names are suggestions, never implicit acquisitions. OCR units
// are retained as evidence but cannot determine the number of stock packages.
export function createReviewedReceiptDraft(receipt, data) {
  const review = createReceiptReview(receipt, [], data.categories);
  const items = eligibleReceiptShopping(data);
  return { ...review, items: review.items.map(line => {
    if (line.kind !== 'product') return line;
    const match = unique(items.filter(item => normalized(item.name) === normalized(line.description)));
    const shopping = match ? shoppingPurchaseExpectation(match) : null;
    const stock = shopping?.stockId
      ? data.stock.find(entry => entry.id === shopping.stockId)
      : unique(data.stock.filter(entry => normalized(entry.name) === normalized(line.description)));
    return { ...line, destination: '', shopping, packages: '',
      target: stock ? shoppingStockSelection(stock, data.categories) : newReceiptStockTarget(line.description) };
  }) };
}

export function prepareReviewedReceiptPurchase(review, data) {
  // Reuse the legacy monetary/header validation, without its catalog or
  // quantity interpretation. Only the explicit stock credit owns quantities.
  const financial = prepareReceiptPurchase({ ...review,
    items: review.items.map(item => ({ ...item, destination: 'expense' })) }, [], data.categories);
  const items = review.items.map((item, index) => {
    const line = financial.items[index];
    if (item.destination === 'expense' && !item.shopping) return line;
    if (item.kind !== 'product' || item.destination !== 'stock' || !item.target) {
      throw receiptValidationError('lineDestination', 'Bitte jede Position ausdrücklich dem Vorrat oder den Ausgaben zuordnen.');
    }
    const draft = { ...item.target, packages: item.packages };
    let credit;
    if (item.shopping) {
      credit = prepareReviewedShoppingPurchase(data, { ...draft, shopping: item.shopping });
    } else {
      credit = { ...prepareReviewedStockCredit(data, draft), shopping: null };
    }
    return { ...line, destination: 'stock', ...credit };
  });
  const newTargets = new Set();
  for (const credit of reviewedReceiptCredits(items)) {
    if (credit.shopping) prepareReviewedShoppingPurchase(data, { ...credit.target, shopping: credit.shopping, packages: credit.packages });
    else prepareReviewedStockCredit(data, { ...credit.target, packages: credit.packages });
    if (!credit.target.stockId) {
      const key = JSON.stringify([credit.target.locationId, normalized(credit.target.name)]);
      if (newTargets.has(key)) throw receiptValidationError('duplicateNewTarget', 'Mehrere Positionen für dasselbe neue Produkt bitte zusammenführen.');
      newTargets.add(key);
    }
  }
  return { ...financial, items };
}

// Multiple receipt lines can fulfill one list entry. Preserve the financial
// lines for fingerprinting and group only explicitly identical stock credits.
export function reviewedReceiptCredits(items) {
  const allocations = new Map();
  const credits = [];
  items.forEach((item, index) => {
    if (item.destination !== 'stock') return;
    if (item.shopping && allocations.has(item.shopping.id)) {
      const group = allocations.get(item.shopping.id);
      if (JSON.stringify(group.target) !== JSON.stringify(item.target) ||
          JSON.stringify(group.shopping) !== JSON.stringify(item.shopping)) {
        throw receiptValidationError('differentTargets', 'Mehrere Positionen für einen Einkaufslisteneintrag müssen dasselbe Produkt verwenden.');
      }
      group.packages += item.packages;
      if (!Number.isSafeInteger(group.packages)) throw receiptValidationError('packagesOverflow', 'Gekaufte Menge zu groß.');
      return;
    }
    const group = { line: index + 1, target: item.target, shopping: item.shopping, packages: item.packages };
    credits.push(group);
    if (item.shopping) allocations.set(item.shopping.id, group);
  });
  return credits;
}
