import { PURCHASE_SHOPS } from '../../constants/shops.js';
import { isGenericRetailerName, normalizeRetailerName } from '../../domain/retailerAliases.js';

// This label belongs only to the reference price, never a receipt or quote.
export function isUsualRetailerLabel(value) {
  return typeof value === 'string' && value === value.trim() && value.length <= 120 &&
    !isGenericRetailerName(value) && [...value].every(char => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127);
}

export function usualRetailerOptions(retailers = [], current) {
  // Prefer an existing canonical retailer name over a differently cased
  // default chain. Preserve a stored choice even if a retailer was renamed.
  const labels = [current, ...retailers.map(row => row?.name), ...PURCHASE_SHOPS].filter(isUsualRetailerLabel);
  const seen = new Set();
  return labels.filter(label => {
    const key = normalizeRetailerName(label);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function knownUsualRetailer(value, retailers, current) {
  return isUsualRetailerLabel(value) && usualRetailerOptions(retailers, current).includes(value);
}

// A weighted regular-price estimate may combine shops. Only identify a
// supermarket when every contributing receipt has the same resolved source.
export function estimatedUsualRetailer(contributors) {
  const first = contributors[0]?.retailer;
  return first?.id && isUsualRetailerLabel(first.label) && contributors.every(row => row.retailer?.id === first.id &&
    row.retailer.label === first.label) ? first.label : null;
}
