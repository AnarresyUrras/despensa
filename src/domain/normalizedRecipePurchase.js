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

const stockUnits = new Map(
  ['packages','cans','jars','bags','pieces','cartons'].map(unit => [translateStockUnitGerman(unit), unit])
);
const ingredientName = value => value.trim().toLowerCase().normalize('NFC').replace(/\s+/gu, ' ');

export function normalizedRecipeNewProductTarget(form) {
  return { newProduct: true, name: form.name.trim(), locationId: form.locationId,
    stockUnit: stockUnits.get(form.unit), packSize: Number(form.packSize),
    packUnit: form.packUnit === 'Stk' ? 'pieces' : form.packUnit };
}

export function normalizedCatalogPlacementTarget(product, locationId) {
  return { existingProduct: true, productId: product.id, locationId,
    stockUnit: product.stockUnit, packSize: product.packSize, packUnit: product.packUnit };
}

export function normalizedRecipePackageDetails(form) {
  return { packSize: Number(form.packSize), packUnit: form.packUnit === 'Stk' ? 'pieces' : form.packUnit };
}

export function normalizedRecipePurchaseRemaining(shopping, target, packages, packageDetails) {
  if (packageDetails !== undefined) {
    requirePurchase(!target.newProduct && target.packSize === null && target.packUnit === null,
      'existing-package-details');
    requirePurchase(packageDetails && Number.isFinite(packageDetails.packSize) &&
      packageDetails.packSize > 0 && ['g','ml','pieces'].includes(packageDetails.packUnit), 'invalid-package-details');
  }
  const packing = packageDetails ?? target;
  return reviewedPurchaseRemaining(shopping, {
    unit: translateStockUnitGerman(target.stockUnit),
    packSize: packing.packSize,
    packUnit: packing.packUnit === 'pieces' ? 'Stk' : packing.packUnit
  }, packages);
}

export function prepareNormalizedRecipePurchase(data, draft) {
  const shopping = data.shopping.find(item => item.id === draft.shopping?.id);
  requirePurchase(data.storageVersion === 2 && canConfirmNormalizedRecipePurchase(shopping) &&
    JSON.stringify(shopping) === JSON.stringify(draft.shopping), 'shopping-changed');
  let target;
  if (draft.target?.newProduct === true) {
    const { name, locationId, stockUnit, packSize, packUnit } = draft.target;
    requirePurchase(typeof name === 'string' && name.trim() && name.trim().length <= 300 &&
      data.locations.some(location => location.id === locationId), 'invalid-product');
    const trimmed = name.trim();
    requirePurchase(!data.products.some(product => ingredientName(product.name) === ingredientName(trimmed)),
      'duplicate-product');
    target = { newProduct: true, name: trimmed, locationId, stockUnit, packSize, packUnit };
  } else if (draft.target?.existingProduct === true) {
    const { productId, locationId } = draft.target;
    const product = data.products.find(item => item.id === productId);
    requirePurchase(product && data.locations.some(location => location.id === locationId), 'stock-target-conflict');
    target = normalizedCatalogPlacementTarget(product, locationId);
    requirePurchase(Object.keys(target).length === Object.keys(draft.target).length &&
      Object.keys(target).every(key => target[key] === draft.target[key]), 'stock-target-conflict');
  } else {
    target = normalizedRecipePurchaseTarget(data, draft.target?.stockId);
    requirePurchase(target && Object.keys(target).length === Object.keys(draft.target ?? {}).length &&
      Object.keys(target).every(key => target[key] === draft.target[key]), 'stock-target-conflict');
  }
  const packages = Number(draft.packages);
  const { packageDetails } = draft;
  normalizedRecipePurchaseRemaining(shopping, target, packages, packageDetails);
  return { shopping: structuredClone(shopping), target, packages,
    ...(packageDetails === undefined ? {} : { packageDetails: {
      packSize: packageDetails.packSize, packUnit: packageDetails.packUnit
    } }) };
}
