import { SHOPS } from '../../constants/shops.js';
import { today } from '../../utils/dates.js';
import { isUsualRetailerLabel } from './usualRetailer.js';
import { normalizeRetailerName } from '../../domain/retailerAliases.js';

export const verdictFor = (p, v, size) => {
  const ps = p.packSize || 1;
  const offerU = v / (size || ps);
  const usualU = p.usualPrice / ps;
  const targetU = p.targetPrice / ps;

  if (p.hasReferencePrice !== undefined && (p.packSizeKnown === false || !(offerU > 0))) return null;
  if (p.hasReferencePrice !== undefined && !(targetU > 0) && !(usualU > 0)) return null;
  if (offerU <= targetU && (p.hasReferencePrice === undefined || targetU > 0)) return { kind: 'good', rating: 'top' };
  if (offerU <= usualU * 0.92) return { kind: 'mid', rating: 'good' };
  if (offerU < usualU) return { kind: 'mid', rating: 'smallDiscount' };
  if (p.hasReferencePrice !== undefined && !(usualU > 0)) return null;
  return { kind: 'bad', rating: 'notAnOffer' };
};

// Letzter bekannter Preis pro Geschäft
export const lastPrice = (p, shop) =>
  [...(p.comparisonHistory ?? p.priceHistory ?? [])]
    .reverse()
    .find(h => (h.shop || '').toLowerCase() === shop.toLowerCase() &&
      (!p.normalizedProduct || h.unit === (p.normalizedProduct.packUnit ?? 'pieces')));

export const shopsOf = p => {
  const extra = [
    ...(p.comparisonHistory ?? p.priceHistory ?? []).map(h => (h.shop || '').trim()).filter(Boolean),
    ...(p.usualPrice > 0 && isUsualRetailerLabel(p.usualRetailer) ? [p.usualRetailer] : [])
  ];
  const seen = new Set(SHOPS.map(normalizeRetailerName));
  return [...SHOPS, ...extra.filter(label => {
    const key = normalizeRetailerName(label);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  })];
};

export const offerStock = (stock, p) =>
  stock
    .filter(s => p.normalizedProduct ? s.productId === p.id : s.name === p.name)
    .reduce((a, s) => a + s.closed + s.opened, 0);

export function recordPrice(d, p, shop, v) {
  const c = d.catalog.find(x => x.id === p.id);
  if (!c) return;
  c.priceHistory = [
    ...(c.priceHistory || []),
    { date: today(), price: v, size: c.packSize, shop }
  ].slice(-150);
  if (v < c.bestPrice) c.bestPrice = Math.round(v * 100) / 100;
}

export function removePrice(d, p, entry) {
  const c = d.catalog.find(x => x.id === p.id);
  if (!c) return;
  const i = (c.priceHistory || []).findIndex(
    h => h.date === entry.date && h.shop === entry.shop &&
      h.price === entry.price
  );
  if (i >= 0) c.priceHistory.splice(i, 1);
}
