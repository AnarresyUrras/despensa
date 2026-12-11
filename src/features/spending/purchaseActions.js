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
  formRetry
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
    const a = prompt(`Wie viele Packungen „${p.name}“ bei ${shop} gekauft?`, '1');
    const n = Math.round(num(a));
    if (!n) return;

    const price = purchasePackPrice(p, last);

    if (supabase) {
      return runInventoryWorkflow('register_purchase', { productId: p.id, shop, qty: n, observation: last }, () => {
        setMessage(`${n}× ${p.name} bei ${shop} erfasst und zum Vorrat hinzugefügt.`);
      });
    }
    update(d => applyLocalPurchase(d, p, shop, n, price, logMove), () => {
      setMessage(`${n}× ${p.name} bei ${shop} erfasst und zum Vorrat hinzugefügt.`);
    }, formRetry('buy-' + p.id + '-' + shop, [n, price]));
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
