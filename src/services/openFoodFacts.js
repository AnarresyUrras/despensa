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

const LOOKUP_TIMEOUT_MS = 6000;

// Only product-code digits (UPC/EAN/GTIN lengths) may be sent to the provider.
// A scanner can also decode QR URLs or unrelated text; never forward those.
export async function lookupEan(ean) {
  const code = typeof ean === 'string' ? ean.trim() : '';
  if (!/^\d{7,14}$/.test(code)) return null;

  const controller = new AbortController();
  let timer;
  try {
    const deadline = new Promise(resolve => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(null);
      }, LOOKUP_TIMEOUT_MS);
    });
    // Bound the entire request, including reading its response body.
    return await Promise.race([requestProduct(code, controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

async function requestProduct(code, signal) {
  try {
    const url =
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json` +
      '?fields=product_name,product_name_de,product_quantity,product_quantity_unit';

    // User-triggered only. No background prefetch, retries or product cache
    // that would survive a session/household change. A provider failure falls
    // back to manual entry rather than sending additional data.
    const response = await fetch(url, {
      signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      redirect: 'error'
    });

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
