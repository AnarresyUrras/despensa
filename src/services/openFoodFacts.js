import { normalizePackageMetadata } from '../features/inventory/stockPackageRules.js';

const LOOKUP_TIMEOUT_MS = 6000;
const RATE_WINDOW_MS = 60000;
// Conservative per-page budget below the published 15 requests/minute/IP.
// This does not pretend to enforce an IP-wide budget across devices/tabs.
const RATE_BUDGET = 12;

function normalizeFoodFactsUnit(value) {
  const unit = String(value ?? '').trim().toLowerCase();
  return ['pcs', 'pc', 'pieces', 'piece'].includes(unit) ? 'Stk' : unit;
}

function productName(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function retryAfterMs(response, now) {
  const value = response.headers?.get?.('Retry-After');
  if (!value) return RATE_WINDOW_MS;
  const milliseconds = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  // Do not retry more eagerly than our own rolling window, or earlier than a
  // valid server-supplied limit. An unparseable value uses the local window.
  return Number.isFinite(milliseconds) ? Math.max(RATE_WINDOW_MS, milliseconds) : RATE_WINDOW_MS;
}

// Results are suggestions, not a local mirror of the Open Food Facts database.
// Only coalesce concurrent requests; no persistent or completed-result cache.
// The caller's existing local catalog always has priority.
export function createFoodFactsLookup({
  fetchProduct = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
  online = () => globalThis.navigator?.onLine !== false,
  timeoutMs = LOOKUP_TIMEOUT_MS
} = {}) {
  const inFlight = new Map();
  let requests = [];
  let cooldownUntil = 0;

  async function request(code) {
    const controller = new AbortController();
    let timer;
    try {
      const result = async () => {
        // Only a syntactically valid numeric code and the four used fields
        // travel to the existing external source. No app credentials, images,
        // household identifiers or receipt contents.
        const url = `https://world.openfoodfacts.org/api/v2/product/${code}.json` +
          '?fields=product_name,product_name_de,product_quantity,product_quantity_unit';
        const response = await fetchProduct(url, {
          method: 'GET',
          signal: controller.signal,
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
          redirect: 'error'
        });
        if (response.status === 429 || response.status === 503) {
          const time = now();
          cooldownUntil = Math.max(cooldownUntil, time + retryAfterMs(response, time));
        }
        if (!response.ok) return null;
        const data = await response.json();
        if (data?.status !== 1 || !data.product || typeof data.product !== 'object') return null;
        const product = data.product;
        const name = productName(product.product_name_de) || productName(product.product_name);
        const { packSize, packUnit } = normalizePackageMetadata({
          packSize: product.product_quantity,
          packUnit: normalizeFoodFactsUnit(product.product_quantity_unit)
        });
        return name || packSize ? { name, size: packSize, unit: packUnit } : null;
      };
      // Abort the HTTP request and release the UI on a bounded deadline even
      // if an implementation fails to settle the pending body read on abort.
      const timeout = new Promise(resolve => {
        timer = setTimeout(() => {
          controller.abort();
          resolve(null);
        }, timeoutMs);
      });
      return await Promise.race([result(), timeout]);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return async code => {
    if (typeof code !== 'string' || !/^\d{8,14}$/.test(code) || !online()) return null;
    if (inFlight.has(code)) return inFlight.get(code);
    const time = now();
    requests = requests.filter(timestamp => time - timestamp < RATE_WINDOW_MS);
    if (time < cooldownUntil || requests.length >= RATE_BUDGET) return null;
    requests.push(time);
    const pending = request(code).finally(() => inFlight.delete(code));
    inFlight.set(code, pending);
    return pending;
  };
}

export const lookupEan = createFoodFactsLookup();
