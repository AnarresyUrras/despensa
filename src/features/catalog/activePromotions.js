import { isGenericRetailerName } from '../../domain/retailerAliases.js';
import { getAvailableQuantity } from '../../domain/stockPackageRules.js';

const dateNumber = value => {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/u.test(value)) return null;
  const n = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(n) && new Date(n).toISOString().slice(0, 10) === value ? n : null;
};
const text = (value, limit) => typeof value === 'string' && value.trim() === value && value.length > 0 && [...value].length <= limit && !/\p{Cc}/u.test(value);
export const promotionUnitPrice = p => p.amountCents / p.size * (p.unit === 'pieces' ? 1 : 1000);

export function validPromotion(p) {
  return p && text(p.productId, 120) && text(p.shop, 120) && !isGenericRetailerName(p.shop) && text(p.source, 300) &&
    Number.isSafeInteger(p.amountCents) && p.amountCents > 0 && p.amountCents <= 999999999 &&
    Number.isFinite(p.size) && p.size >= 0.000001 && p.size <= 1000000000 &&
    ['g', 'ml', 'pieces'].includes(p.unit) && (p.unit !== 'pieces' || Number.isInteger(p.size)) &&
    [p.date, p.validFrom, p.validUntil].every(d => dateNumber(d) !== null) &&
    p.validFrom <= p.validUntil && p.date <= p.validUntil && typeof p.active === 'boolean';
}

export function isActivePromotion(p, today) {
  return Boolean(validPromotion(p) && dateNumber(today) !== null && p.active &&
    p.date <= today && p.validFrom <= today && today <= p.validUntil);
}

const nameKey = s => String(s ?? '').normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
export function promotionRows(promotions, products, stock, shopping, today) {
  const productMap = new Map(products.map(p => [p.id, p]));
  const stockMap = new Map(stock.map(s => [s.id, s]));
  const productNames = new Map();
  for (const product of products) {
    const key = nameKey(product.name);
    productNames.set(key, (productNames.get(key) ?? 0) + 1);
  }
  return promotions.flatMap(p => {
    const product = productMap.get(p.productId);
    if (!product || !validPromotion(p)) return [];
    const positions = stock.filter(s => s.productId === p.productId);
    const listed = shopping.some(s => (!s.done || /^(manual-shopping|offer-shopping):/u.test(s.id)) && (
      (s.productId || stockMap.get(s.stockId)?.productId) === p.productId ||
      (!s.productId && !s.stockId && nameKey(s.name) === nameKey(product.name))
    ));
    const stockKnown = positions.length > 0 && positions.every(s =>
      Number.isFinite(s.closed) && Number.isFinite(s.opened) && s.closed >= 0 && s.opened >= 0);
    const stockCount = stockKnown ? positions.reduce((sum, s) => sum + s.closed + s.opened, 0) : null;
    const low = stockKnown && positions.some(s => s.min > 0 && s.closed + s.opened < s.min);
    const amounts = positions.map(s => getAvailableQuantity({ ...s,
      packSize:product.normalizedProduct?.packSize,
      packUnit:product.normalizedProduct?.packUnit === 'pieces' ? 'Stk' : product.normalizedProduct?.packUnit }));
    const amountKnown = amounts.length && amounts.every(a=>['known','partial'].includes(a.status) && Number.isFinite(a.quantity) && a.unit===amounts[0].unit);
    const stockAmount = amountKnown ? amounts.reduce((sum,a)=>sum+a.quantity,0) : null;
    const stockAmountUnit = amountKnown ? amounts[0].unit : null;
    const stockAmountKind = !amountKnown ? 'unknown' : amounts.some(a=>a.status==='partial') ? 'partial' :
      amounts.some(a=>a.estimated) ? 'estimated' : 'known';
    const compatible = product.normalizedProduct?.packUnit === p.unit &&
      Number.isFinite(product.normalizedProduct?.packSize) && product.normalizedProduct.packSize > 0;
    const targetKnown = Number.isFinite(product.targetPrice) && product.targetPrice > 0;
    const belowTarget = compatible && targetKnown &&
      p.amountCents / 100 / p.size <= product.targetPrice / product.normalizedProduct.packSize;
    return [{ ...p, product, listed, low, stockCount, stockAmount, stockAmountUnit, stockAmountKind, compatible, targetKnown, belowTarget,
      ambiguous:productNames.get(nameKey(product.name)) !== 1,
      current: isActivePromotion(p, today), need: listed || low }];
  }).sort((a, b) => Number(b.current) - Number(a.current) ||
    Number(b.need) - Number(a.need) || Number(b.belowTarget) - Number(a.belowTarget) ||
    a.product.name.localeCompare(b.product.name) || a.id.localeCompare(b.id));
}

export function promotionAlerts(rows, today, maxAge) {
  const day = dateNumber(today);
  const eligible = rows.filter(r => isActivePromotion(r, today) && r.need && r.belowTarget &&
    !r.ambiguous && day !== null && day - dateNumber(r.date) <= maxAge * 86400000);
  const byShop = new Map();
  for (const row of eligible) {
    const key = JSON.stringify([row.productId, nameKey(row.shop)]);
    const old = byShop.get(key);
    if (!old || promotionUnitPrice(row) < promotionUnitPrice(old) ||
        (promotionUnitPrice(row) === promotionUnitPrice(old) && (row.date > old.date ||
          (row.date === old.date && row.id < old.id)))) byShop.set(key,row);
  }
  return [...byShop.values()];
}
