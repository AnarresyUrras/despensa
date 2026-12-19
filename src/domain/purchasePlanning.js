import {
  acquiredPackageCount, purchaseAmount, purchasePackage, PurchaseReviewRequired,
  remainingPurchaseAmount, requirePurchase
} from './purchaseQuantities.js';

const isId = value => typeof value === 'string' && value.trim().length > 0;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
const barcode = value => typeof value === 'string' ? value.trim() : '';

function indexRows(rows) {
  if (!Array.isArray(rows)) throw new TypeError('Expected normalized household records');
  const index = new Map();
  for (const row of rows) {
    if (!isRecord(row) || !isId(row.id) || index.has(row.id)) throw new TypeError('Invalid or duplicate record identity');
    index.set(row.id, row);
  }
  return index;
}

// A configured but invalid reference is a problem, not an invitation to guess.
export function resolvePurchaseLocation(snapshot, product, explicitLocationId = null) {
  const valid = id => isId(id) && snapshot.locations.some(location => location.id === id);
  const resolve = (id, source) => valid(id) ? { locationId: id, source } : { reason: 'unknown-location' };
  if (explicitLocationId != null) return resolve(explicitLocationId, 'explicit');
  if (product.defaultLocationId != null) return resolve(product.defaultLocationId, 'product');
  if (product.categoryId != null) {
    const category = snapshot.categories.find(item => item.id === product.categoryId);
    if (!category) return { reason: 'unknown-category' };
    if (category.defaultLocationId != null) return resolve(category.defaultLocationId, 'category');
  }
  const placements = new Set(snapshot.stock.filter(item => item.productId === product.id).map(item => item.locationId));
  if (placements.size === 1) return resolve(placements.values().next().value, 'stock');
  return { reason: 'location-required' };
}

function resolveProduct(line, products, creations, categories, reservedIds, locations) {
  requirePurchase(!(line.productId != null && line.newProduct != null), 'conflicting-product-choice');
  requirePurchase(line.ean == null || typeof line.ean === 'string', 'invalid-barcode');
  const ean = barcode(line.ean);
  const barcodeMatches = value => [...products.values()].filter(item => barcode(item.ean) === value);
  let product;
  if (line.newProduct != null) {
    const candidate = line.newProduct;
    requirePurchase(isRecord(candidate) && isId(candidate.id) && isId(candidate.name) &&
      typeof candidate.ean === 'string', 'invalid-new-product');
    requirePurchase(!reservedIds.has(candidate.id), 'product-id-already-used');
    requirePurchase(!barcode(candidate.ean) || barcodeMatches(barcode(candidate.ean)).length === 0, 'barcode-already-known');
    requirePurchase(candidate.categoryId == null || categories.has(candidate.categoryId), 'unknown-category');
    requirePurchase(candidate.defaultLocationId == null || locations.has(candidate.defaultLocationId), 'unknown-location');
    // Whitelist canonical master data; never copy receipt text, prices or
    // quantity information into a new Product.
    product = {
      id: candidate.id, name: candidate.name, ean: barcode(candidate.ean),
      categoryId: candidate.categoryId ?? null,
      defaultLocationId: candidate.defaultLocationId ?? null,
      packSize: candidate.packSize ?? null, packUnit: candidate.packUnit ?? null,
      stockUnit: candidate.stockUnit
    };
    if (candidate.usage != null) {
      requirePurchase(['ingredient', 'readyMeal', 'other'].includes(candidate.usage), 'invalid-product-usage');
      product.usage = candidate.usage;
    }
    reservedIds.add(product.id);
    products.set(product.id, product);
    creations.push(product);
  } else if (line.productId != null) {
    product = products.get(line.productId);
    requirePurchase(product, 'unknown-product');
  } else if (ean) {
    const matches = barcodeMatches(ean);
    requirePurchase(matches.length <= 1, 'ambiguous-product-barcode');
    product = matches[0];
    requirePurchase(product, 'product-required');
  } else {
    requirePurchase(false, 'product-required');
  }
  requirePurchase(!ean || ean === barcode(product.ean), 'product-barcode-conflict');
  return product;
}

function expiryOf(value) {
  if (value == null || value === '') return null;
  requirePurchase(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value), 'invalid-expiry');
  const date = new Date(value + 'T00:00:00Z');
  requirePurchase(Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value, 'invalid-expiry');
  return value;
}

function resolveStock(line, stock, productId, locationId, expiry) {
  const matches = stock.filter(item => item.productId === productId &&
    item.locationId === locationId && (item.expiry || null) === expiry);
  if (line.stockId != null) {
    const chosen = matches.find(item => item.id === line.stockId);
    requirePurchase(chosen, 'stock-target-conflict');
    return chosen;
  }
  requirePurchase(matches.length <= 1, 'ambiguous-stock');
  return matches[0] ?? null;
}

function validateReceipt(receipt) {
  requirePurchase(isRecord(receipt) && isId(receipt.fingerprint) &&
    count(receipt.totalCents) && /^[A-Z]{3}$/u.test(receipt.currency ?? '') &&
    isId(receipt.retailer), 'invalid-receipt');
}

function validatePrice(line, source) {
  requirePurchase(line.paidCents == null || count(line.paidCents), 'invalid-price');
  if (source === 'manual' && line.paidCents != null) {
    requirePurchase(typeof line.currency === 'string' && /^[A-Z]{3}$/u.test(line.currency), 'currency-required');
  }
}

function applyShoppingAllocations(line, shopping, remaining, product, pack, purchased) {
  const ids = line.shoppingItemIds ?? [];
  requirePurchase(Array.isArray(ids) && new Set(ids).size === ids.length, 'invalid-shopping-selection');
  let budget = purchased * pack.size;
  const allocations = [];
  for (const id of ids) {
    const item = shopping.get(id);
    requirePurchase(item && item.done !== true && ['manual', 'derived'].includes(item.kind), 'shopping-item-unavailable');
    const bound = remaining.get(id);
    requirePurchase((item.productId == null || item.productId === product.id) &&
      (!bound || bound.productId === product.id), 'shopping-product-conflict');
    if (item.kind === 'derived') continue; // Recompute from committed stock, never decrement twice.
    const amount = { ...item.amount, quantity: bound?.quantity ?? item.amount?.quantity };
    if (bound?.quantity === 0) continue;
    const { total, step } = purchaseAmount(amount, product, pack);
    // A stock-unit request cannot be fulfilled with a fraction of a package.
    const fulfilled = Math.min(total, Math.floor(budget / step) * step);
    if (fulfilled > 0) {
      remaining.set(id, { productId: product.id, quantity: remainingPurchaseAmount(total - fulfilled, amount, pack) });
      allocations.push({ id, quantity: remainingPurchaseAmount(fulfilled, amount, pack), basis: amount.basis, unit: amount.unit });
      budget -= fulfilled;
    }
  }
  return allocations;
}

// A known identity is a suggestion, not a name-based match or confirmation.
// The caller reviews the proposed list item IDs before sending the request.
export function suggestPurchaseShoppingMatches(snapshot, productId) {
  if (!isId(productId)) return [];
  return snapshot.shopping.filter(item => item.done !== true && item.productId === productId &&
    ['manual', 'derived'].includes(item.kind)).map(item => item.id);
}

function createCredit(credits, target, existing, packages, pack) {
  const key = JSON.stringify([target.productId, target.locationId, target.expiry, target.stockId]);
  let credit = credits.get(key);
  if (!credit) {
    requirePurchase(!existing || (count(existing.closed) && count(existing.opened)), 'invalid-existing-stock');
    credit = { ...target, expectedClosed: existing?.closed ?? 0, expectedOpened: existing?.opened ?? 0, addedClosed: 0 };
    credits.set(key, credit);
  }
  const next = credit.expectedClosed + credit.addedClosed + packages;
  requirePurchase(Number.isSafeInteger(next) &&
    Number.isSafeInteger((next + credit.expectedOpened) * pack.size), 'stock-overflow');
  credit.addedClosed += packages;
}

// Pure proposal over one normalized household snapshot. No IDs are generated,
// inventory mutated, or persistence attempted here. Server authorization,
// operation replay and revalidation under lock belong to the commit workflow.
export function planPurchase(snapshot, request) {
  if (request?.cancelled === true) return { status: 'cancelled' };
  let lineId;
  try {
    requirePurchase(isRecord(request) && isId(request.operationId), 'invalid-operation');
    if ((snapshot.recordedOperationIds ?? []).includes(request.operationId)) return { status: 'already-confirmed' };
    requirePurchase(['manual', 'receipt'].includes(request.source) &&
      isId(request.acquiredAt) && Number.isFinite(Date.parse(request.acquiredAt)) &&
      Array.isArray(request.lines) && request.lines.length > 0, 'invalid-purchase-request');
    const fromReceipt = request.source === 'receipt';
    if (fromReceipt) {
      validateReceipt(request.receipt);
      requirePurchase(!(snapshot.recordedReceiptFingerprints ?? []).includes(request.receipt.fingerprint), 'receipt-already-recorded');
    } else {
      requirePurchase(request.receipt == null, 'purchase-method-conflict');
    }

    const products = indexRows(snapshot.products);
    const categories = indexRows(snapshot.categories);
    const locations = indexRows(snapshot.locations);
    const stocks = indexRows(snapshot.stock);
    const shopping = indexRows(snapshot.shopping);
    const reservedIds = new Set([...products.keys(), ...categories.keys(), ...locations.keys(),
      ...stocks.keys(), ...shopping.keys()]);
    const creations = [];
    const credits = new Map();
    const purchases = [];
    const remaining = new Map();
    const expenses = fromReceipt ? [{
      totalCents: request.receipt.totalCents, currency: request.receipt.currency,
      receiptFingerprint: request.receipt.fingerprint
    }] : [];
    const lineIds = new Set();
    for (const line of request.lines) {
      requirePurchase(isRecord(line) && isId(line.id) && !lineIds.has(line.id), 'invalid-purchase-line-id');
      lineIds.add(line.id);
    }
    for (const line of request.lines) {
      lineId = line.id;
      validatePrice(line, request.source);
      if (line.expenseOnly === true) {
        requirePurchase(fromReceipt && line.productId == null && line.newProduct == null &&
          (line.shoppingItemIds ?? []).length === 0, 'invalid-expense-only-line');
        continue;
      }

      if (!fromReceipt) requirePurchase(Array.isArray(line.shoppingItemIds) &&
        line.shoppingItemIds.length > 0, 'shopping-selection-required');
      const product = resolveProduct(line, products, creations, categories, reservedIds, locations);
      const pack = purchasePackage(product);
      const packages = acquiredPackageCount(line.amount, product, pack);
      // Selecting a concrete stock row is itself an explicit destination;
      // never redirect that selection to the product/category default.
      const selectedStock = line.stockId == null ? null : stocks.get(line.stockId);
      if (line.stockId != null) {
        requirePurchase(selectedStock && selectedStock.productId === product.id &&
          (line.locationId == null || line.locationId === selectedStock.locationId), 'stock-target-conflict');
      }
      const destination = resolvePurchaseLocation(snapshot, product, line.locationId ?? selectedStock?.locationId);
      requirePurchase(destination.locationId, destination.reason);
      const expiry = expiryOf(line.expiry);
      const existing = resolveStock(line, snapshot.stock, product.id, destination.locationId, expiry);
      const target = { stockId: existing?.id ?? null, productId: product.id, locationId: destination.locationId, expiry };
      createCredit(credits, target, existing, packages, pack);
      const fulfilledShopping = applyShoppingAllocations(line, shopping, remaining, product, pack, packages);
      purchases.push({
        lineId, ...target, productName: product.name, packageCount: packages, stockUnit: product.stockUnit,
        packSize: product.packSize ?? null, packUnit: product.packUnit ?? null,
        source: request.source, acquiredAt: request.acquiredAt, paidCents: line.paidCents ?? null,
        currency: line.paidCents == null ? null : fromReceipt ? request.receipt.currency : line.currency,
        receiptFingerprint: fromReceipt ? request.receipt.fingerprint : null,
        shoppingItemIds: [...(line.shoppingItemIds ?? [])], fulfilledShopping
      });
      if (!fromReceipt && line.paidCents != null) {
        expenses.push({ lineId, totalCents: line.paidCents, currency: line.currency });
      }
    }
    return {
      status: 'ready', operationId: request.operationId, source: request.source,
      productCreations: creations, stockCredits: [...credits.values()], purchases, expenses,
      receipt: fromReceipt ? {
        fingerprint: request.receipt.fingerprint, totalCents: request.receipt.totalCents,
        currency: request.receipt.currency, retailer: request.receipt.retailer, acquiredAt: request.acquiredAt,
        lineIds: [...lineIds]
      } : null,
      shoppingUpdates: [...remaining].map(([id, value]) => ({ id, remainingQuantity: value.quantity })),
      recomputeDerivedRequirements: purchases.length > 0
    };
  } catch (error) {
    if (!(error instanceof PurchaseReviewRequired)) throw error;
    return { status: 'review-required', reason: error.reason, ...(lineId ? { lineId } : {}) };
  }
}
