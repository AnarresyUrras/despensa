import { receiptValidationError } from './receiptValidationError.js';
import { createPurchaseHeader } from '../purchaseHeader.js';
import { isGenericRetailerName, normalizeRetailerName, resolveRetailer } from '../retailerAliases.js';

// Historical scans have no canonical v2 lines. Treat a matching date,
// retailer and paid amount as a warning, not proof of an identical receipt.
function matchesHistoricalReceipt(header, data, retailer) {
  const storeKey = name => name.trim() ? normalizeRetailerName(name) : '';
  const retailerKeys = new Set([header.store, ...(retailer ? [retailer.name, ...retailer.aliases] : [])].map(storeKey));
  return (data.purchases ?? []).some(purchase => {
    if (purchase.date !== header.date ||
        typeof purchase.receiptFingerprint !== 'string' || !purchase.receiptFingerprint.trim()) return false;
    const total = Number.isSafeInteger(purchase.totalCents) ? purchase.totalCents :
      purchase.qty === 1 && Number.isFinite(purchase.price) ? Math.round(purchase.price * 100) : null;
    const name = purchase.store ?? purchase.shop;
    return total === header.totalCents && (
      (header.retailerId !== null && purchase.retailerId === header.retailerId) ||
      (typeof name === 'string' && retailerKeys.has(storeKey(name)))
    );
  });
}

// Shared boundary for manual and scanned purchases. IDs are assigned by the
// caller once and retained across retries; no persistence happens here.
export function prepareNormalizedPurchase(draft, data) {
  if (draft.invoice && (data.purchases ?? []).some(purchase => purchase.id === draft.id)) {
    throw receiptValidationError('possibleDuplicate', 'Delivery invoice already registered');
  }
  const store = draft.store.trim();
  const generic = isGenericRetailerName(store);
  const retailer = generic ? null : resolveRetailer(data.retailers, store);
  const retailerId = generic ? null : retailer?.id ?? draft.retailerId;
  const selectedRetailer = data.retailers.find(record => record.id === retailerId);
  if (!generic && !retailer && (!retailerId ||
      (selectedRetailer ? draft.confirmRetailerAlias !== true : draft.createRetailer !== true))) {
    throw receiptValidationError('confirmRetailer', 'Retailer confirmation required');
  }
  if (retailer && draft.retailerId && draft.retailerId !== retailer.id) {
    throw receiptValidationError('retailerChanged', 'Retailer identity changed');
  }
  const newProducts = draft.newProducts ?? [];
  const existingIds = new Set(data.products.map(product => product.id));
  for (const product of newProducts) {
    if (existingIds.has(product.id)) throw receiptValidationError('duplicateProduct', 'Duplicate product identity');
    existingIds.add(product.id);
    if (!draft.lines.some(line => line.productId === product.id)) throw receiptValidationError('unusedProduct', 'Unused new product');
  }
  const products = new Map([...data.products, ...newProducts].map(product => [product.id, product]));
  const locations = new Set(data.locations.map(location => location.id));
  const header = createPurchaseHeader({
    ...draft, store, retailerId,
    lines: draft.lines.map(line => {
      if (line.productId == null) return line;
      const product = products.get(line.productId);
      if (!product) throw receiptValidationError('missingProduct', 'Product no longer available');
      const locationId = line.locationId ?? product.defaultLocationId;
      if (!locations.has(locationId)) throw receiptValidationError('location', 'Location required');
      return { ...line, locationId, packSize: line.packSize ?? product.packSize,
        packUnit: line.packUnit ?? product.packUnit, referenceAmountCents: null };
    })
  });
  if (draft.allowDuplicate !== true && matchesHistoricalReceipt(header, data, selectedRetailer)) {
    throw receiptValidationError('possibleDuplicate', 'Kassenbon möglicherweise bereits erfasst. Nur bestätigen, wenn es ein separater Einkauf ist.');
  }
  return { ...header, newProducts, createRetailer: !generic && !retailer && !selectedRetailer,
    allowDuplicate: draft.allowDuplicate === true,
    confirmRetailerAlias: draft.confirmRetailerAlias === true };
}
