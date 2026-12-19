import { translateStockUnitGerman } from '../constants/stockUnitLabels.js';
import { requirePurchase } from './purchaseQuantities.js';
import { reviewedPurchaseRemaining } from './reviewedShoppingPurchase.js';

export function canConfirmNormalizedRecipePurchase(item) {
  return typeof item?.id === 'string' && item.id.startsWith('physical-manual:') &&
    item.done === false && !item.auto && !item.stockId && !item.productId &&
    ['g', 'ml', 'Stk'].includes(item.unit);
}

export function normalizedRecipePurchaseTarget(data, stockId) {
  const stock = data.stock.find(item => item.id === stockId);
  const product = data.products.find(item => item.id === stock?.productId);
  if (!stock || !product) return null;
  return { stockId, productId: product.id, locationId: stock.locationId,
    stockUnit: product.stockUnit, packSize: product.packSize, packUnit: product.packUnit };
}

export function normalizedRecipePurchaseRemaining(shopping, target, packages) {
  return reviewedPurchaseRemaining(shopping, {
    unit: translateStockUnitGerman(target.stockUnit),
    packSize: target.packSize,
    packUnit: target.packUnit === 'pieces' ? 'Stk' : target.packUnit
  }, packages);
}

export function prepareNormalizedRecipePurchase(data, draft) {
  const shopping = data.shopping.find(item => item.id === draft.shopping?.id);
  requirePurchase(data.storageVersion === 2 && canConfirmNormalizedRecipePurchase(shopping) &&
    JSON.stringify(shopping) === JSON.stringify(draft.shopping), 'shopping-changed');
  const target = normalizedRecipePurchaseTarget(data, draft.target?.stockId);
  requirePurchase(target && Object.keys(target).length === Object.keys(draft.target ?? {}).length &&
    Object.keys(target).every(key => target[key] === draft.target[key]), 'stock-target-conflict');
  const packages = Number(draft.packages);
  normalizedRecipePurchaseRemaining(shopping, target, packages);
  return { shopping: structuredClone(shopping), target, packages };
}
