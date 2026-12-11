import { num } from '../../utils/numbers.js';

export function createShoppingActions({
  supabase,
  dataRef,
  shoppingName,
  setShoppingName,
  setEditing,
  setMessage,
  runInventoryWorkflow,
  update,
  logMove,
  formRetry
}) {

  const addShopping = e => {
    e.preventDefault();
    const name = shoppingName.trim();
    if (!name) return;
    return update(d => d.shopping.push({ id: crypto.randomUUID(), name, done: false, qty: 1 }),
      () => setShoppingName(''), formRetry('add-shopping', name));
  };

  const toggleShopping = id => {
    if (supabase) {
      const shopping = dataRef.current.shopping.find(x => x.id === id);
      if (!shopping) return false;
      return runInventoryWorkflow('set_shopping_done', { shopping, done: !shopping.done });
    }
    return update(d => {
      const it = d.shopping.find(s => s.id === id);
      if (!it) return;
      it.done = !it.done;

      // Automatische Einträge buchen den Einkauf in den Vorrat
      if (it.stockId) {
        const s = d.stock.find(x => x.id === it.stockId);
        if (s) {
          if (it.done) {
            s.closed += it.qty;
            logMove(d, s, 'in', it.qty, 'Eingekauft (Einkaufsliste)', 'stock');
          } else {
            const n = Math.min(s.closed, it.qty);
            if (n > 0) {
              s.closed -= n;
              logMove(d, s, 'out', n, 'Einkauf rückgängig', 'stock');
            }
          }
        }
      }
    });
  };

  const changeQty = (id, delta) =>
    update(d => {
      const it = d.shopping.find(s => s.id === id);
      if (it) it.qty = Math.max(1, (Number(it.qty) || 1) + delta);
    });

  const saveShopping = (id, f) => {
    update(d => {
      const it = d.shopping.find(x => x.id === id);
      if (!it) return;
      it.name = f.name.trim() || it.name;
      it.qty = Math.max(1, Math.round(num(f.qty)) || 1);
    }, () => setEditing(null), formRetry('edit-shopping-' + id, f));
  };

  const clearDone = () =>
    update(d => {
      d.shopping = d.shopping.filter(s => !s.done);
    });

  function offerMissing(res) {
    let msg = res.used.length
      ? 'Aus dem Vorrat abgebucht: ' + res.used.join(', ') + '.'
      : '';

    if (res.missing.length) {
      const txt = res.missing.map(m => `${m.name} ×${m.qty}`).join(', ');
      if (confirm(`Im Vorrat fehlen: ${txt}.\\nAuf die Einkaufsliste setzen?`)) {
        update(d => {
          for (const m of res.missing) {
            const ex = d.shopping.find(x => !x.done && !x.auto && x.name === m.name);
            if (ex) ex.qty = (Number(ex.qty) || 1) + m.qty;
            else d.shopping.push({
              id: crypto.randomUUID(), name: m.name, done: false, qty: m.qty
            });
          }
        }, () => setMessage((msg + ' Fehlendes wurde auf die Einkaufsliste gesetzt.').trim()));
        return;
      } else {
        msg += ' Es fehlten: ' + txt + '.';
      }
    }
    if (msg) setMessage(msg.trim());
  }

  const deleteItem = id => update(d => {
    d.shopping = d.shopping.filter(s => s.id !== id);
  });

  return {
    addShopping,
    toggleShopping,
    changeQty,
    saveShopping,
    clearDone,
    deleteItem,
    offerMissing
  };
}
