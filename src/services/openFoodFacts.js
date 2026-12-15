import {
  normalizePackageMetadata
} from '../features/inventory/stockPackageRules.js';

function normalizeFoodFactsUnit(value) {
  const unit = String(value ?? '').trim().toLowerCase();

  if (['pcs', 'pc', 'pieces', 'piece'].includes(unit)) {
    return 'Stk';
  }

  return unit;
}

export async function lookupEan(ean) {
  try {
    const url =
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(ean)}.json` +
      '?fields=product_name,product_name_de,brands,product_quantity,product_quantity_unit';

    const response = await fetch(url);

    if (!response.ok) return null;

    const data = await response.json();

    if (data.status !== 1 || !data.product) {
      return null;
    }

    const product = data.product;

    const name =
      (product.product_name_de || '').trim() ||
      (product.product_name || '').trim();

    const { packSize, packUnit } = normalizePackageMetadata({
      packSize: product.product_quantity,
      packUnit: normalizeFoodFactsUnit(
        product.product_quantity_unit
      )
    });

    return {
      name,
      size: packSize,
      unit: packUnit
    };
  } catch {
    return null;
  }
}
