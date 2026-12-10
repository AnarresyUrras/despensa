import { today } from '../../utils/dates.js';
import { defaultStock } from '../inventory/stockRules.js';

export const purchasePackPrice = (p, last) => last.size
  ? (last.price / last.size) * (p.packSize || 1)
  : last.price;

export function applyLocalPurchase(d, p, shop, n, price, logMove) {
  d.purchases.push({
    id: crypto.randomUUID(),
    date: today(),
    shop,
    name: p.name,
    productId: p.id,
    qty: n,
    price: Math.round(price * 100) / 100,
    usual: p.usualPrice,
    saving: Math.max(0, (p.usualPrice - price) * n)
  });

  let st = d.stock.find(
    x => x.name === p.name && x.location === p.defaultLocation
  );
  if (!st) {
    st = defaultStock(p.name, p.defaultLocation);
    st.ean = p.ean || '';
    d.stock.push(st);
  }
  st.closed += n;
  logMove(d, st, 'in', n, 'Eingekauft bei ' + shop, 'stock');
}
