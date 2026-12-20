import { defaultFormatters, defaultTranslator } from '../../i18n/index.js';
import { num } from '../../utils/numbers.js';
import { parsePrice } from '../../utils/prices.js';
import { purchasePackPrice, applyLocalPurchase } from './purchaseRules.js';

export function createPurchaseActions({
  supabase,
  purchaseForm,
  setPurchaseForm,
  setMessage,
  runInventoryWorkflow,
  update,
  logMove,
  formRetry,
  t = defaultTranslator.t,
  formats = defaultFormatters
}) {

  const addPurchaseFree = e => {
    e.preventDefault();
    const amount = parsePrice(purchaseForm.amount);
    if (!amount) return;

    update(d => d.purchases.push({
      id: crypto.randomUUID(),
      date: purchaseForm.date,
      shop: purchaseForm.shop,
      name: purchaseForm.note.trim() || 'Einkauf',
      qty: 1,
      price: amount,
      usual: 0,
      saving: 0
    }), () => setPurchaseForm({ ...purchaseForm, amount: '', note: '' }), formRetry('add-purchase', purchaseForm));
  };

  // „Gekauft“ in der Preistabelle: Ausgabe + Ersparnis erfassen, Vorrat erhöhen
  const buyProduct = (p, shop, last) => {
    const a = prompt(t('catalog.purchase.quantity', { name: p.name, shop }), '1');
    const n = Math.round(num(a));
    if (!n) return;

    const price = purchasePackPrice(p, last);
    const reportPurchase = () => setMessage(t('catalog.purchase.saved', {
      count: formats.formatNumber(n, { useGrouping: false }),
      name: p.name,
      shop
    }));

    if (supabase) {
      return runInventoryWorkflow('register_purchase', { productId: p.id, shop, qty: n, observation: last }, reportPurchase);
    }
    update(d => applyLocalPurchase(d, p, shop, n, price, logMove), reportPurchase, formRetry('buy-' + p.id + '-' + shop, [n, price]));
  };

  const deletePurchase = id => update(d => {
    d.purchases = d.purchases.filter(p => p.id !== id);
  });

  return {
    addPurchaseFree,
    buyProduct,
    deletePurchase
  };
}
