import { createPurchaseHeader } from '../purchaseHeader.js';
import { resolveRetailer } from '../retailerAliases.js';

// Shared boundary for manual and scanned purchases. IDs are assigned by the
// caller once and retained across retries; no persistence happens here.
export function prepareNormalizedPurchase(draft, data) {
  const store = draft.store.trim();
  const generic = !store || store.toLowerCase() === 'andere';
  const retailer = generic ? null : resolveRetailer(data.retailers, store);
  const retailerId = generic ? null : retailer?.id ?? draft.retailerId;
  if (!generic && !retailer && (!draft.createRetailer || !retailerId)) {
    throw new RangeError('Retailer confirmation required');
  }
  if (retailer && draft.retailerId && draft.retailerId !== retailer.id) {
    throw new RangeError('Retailer identity changed');
  }
  const newProducts = draft.newProducts ?? [];
  const products = new Map([...data.products, ...newProducts].map(product => [product.id, product]));
  const locations = new Set(data.locations.map(location => location.id));
  const header = createPurchaseHeader({
    ...draft, store, retailerId,
    lines: draft.lines.map(line => {
      if (line.productId == null) return line;
      const product = products.get(line.productId);
      if (!product) throw new RangeError('Product no longer available');
      const locationId = line.locationId ?? product.defaultLocationId;
      if (!locations.has(locationId)) throw new RangeError('Location required');
      return { ...line, locationId, packSize: line.packSize ?? product.packSize,
        packUnit: line.packUnit ?? product.packUnit, referenceAmountCents: null };
    })
  });
  return { ...header, newProducts, createRetailer: !generic && !retailer,
    confirmRetailerAlias: draft.confirmRetailerAlias === true };
}
