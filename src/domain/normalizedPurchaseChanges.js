import { createPurchaseHeader } from './purchaseHeader.js';
import { snapshotPurchaseSavings } from './purchasePriceHistory.js';
import { applyNormalizedChanges } from './normalizedHousehold.js';

// IDs are supplied by the caller so retrying the same operation can retain
// its identity. This planner does not replace a server-side transaction.
export function planNormalizedPurchase(data, purchase, {
  newProducts = [], newRetailers = [], createStockId
} = {}) {
  const validated = createPurchaseHeader(purchase);
  // All lines use the same pre-purchase history. A regular line in this
  // receipt must not establish a reference for another line in that receipt.
  const header = createPurchaseHeader({
    ...validated,
    lines: validated.lines.map(line => snapshotPurchaseSavings(data.purchases, validated.retailerId, line))
  });
  if (data.purchases.some(entry => entry.id === header.id)) {
    throw new TypeError('Purchase identity already exists');
  }
  const products = new Map(data.products.map(product => [product.id, product]));
  const locations = new Set(data.locations.map(location => location.id));
  const stocks = new Map();
  const upserts = new Map();
  const put = (kind, record) => upserts.set(record.id, {
    household_id: data.householdId, id: record.id, kind, data: record
  });
  const usedIds = new Set(Object.values(data).filter(Array.isArray).flatMap(records => records.map(record => record.id)));
  const reserve = id => {
    if (typeof id !== 'string' || !id.trim() || usedIds.has(id)) throw new TypeError('Duplicate or invalid new identity');
    usedIds.add(id);
  };
  for (const retailer of newRetailers) {
    reserve(retailer.id);
    if (retailer.id !== header.retailerId) throw new TypeError('Unused new retailer');
    put('retailer', retailer);
  }
  for (const product of newProducts) {
    reserve(product.id);
    const first = header.lines.find(line => line.productId === product.id);
    if (!first || product.defaultLocationId !== first.locationId) throw new TypeError('Invalid new product destination');
    products.set(product.id, product);
    put('product', product);
  }
  for (const stock of data.stock) {
    const key = JSON.stringify([stock.productId, stock.locationId]);
    if (stocks.has(key)) throw new TypeError('Ambiguous stock placement');
    stocks.set(key, stock);
  }
  for (const line of header.lines) {
    if (line.productId === null) continue;
    const product = products.get(line.productId);
    if (!product || !locations.has(line.locationId) || !product.stockUnit) {
      throw new TypeError('Unknown product or destination');
    }
    if (product.packSize === null && product.packUnit === null) {
      const updated = { ...product, packSize: line.packSize, packUnit: line.packUnit };
      products.set(product.id, updated);
      put('product', updated);
    } else if (product.packSize !== line.packSize || product.packUnit !== line.packUnit) {
      throw new TypeError('Purchase package differs from product');
    }
    const key = JSON.stringify([line.productId, line.locationId]);
    let stock = stocks.get(key);
    if (!stock) {
      if (typeof createStockId !== 'function') throw new TypeError('Stock identity factory required');
      const id = createStockId(line.productId, line.locationId);
      reserve(id);
      stock = { id, productId: line.productId, locationId: line.locationId,
        closed: 0, opened: 0, openedRemaining: null, min: 0 };
    }
    const closed = stock.closed + line.packageCount;
    if (!Number.isSafeInteger(closed)) throw new RangeError('Stock count overflow');
    const updated = { ...stock, closed };
    stocks.set(key, updated);
    put('stock', updated);
  }
  reserve(header.id);
  put('purchase', header);
  const changes = { upserts: [...upserts.values()], deletedIds: [] };
  return { changes, snapshot: applyNormalizedChanges(data, data.householdId, changes) };
}
