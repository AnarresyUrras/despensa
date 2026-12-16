import { assertFormUnchanged } from '../../services/outbox/outboxReview.js';
import { addPlannedShortages } from './recipeShortageShopping.js';
import { num } from '../../utils/numbers.js';
import {
  dismissShoppingRequirement,
  restoreShoppingRequirement,
  removeShoppingCheck,
  setShoppingChecked,
  selectShoppingItems,
  isShoppingCompleted,
  projectShoppingState,
  matchesShoppingPurchase,
  isLegacyShoppingPurchase,
  hasExpiredShoppingDismissal,
  syncAutoShopping
} from './shoppingRequirements.js';

export function createShoppingActions({
  supabase,
  dataRef,
  shoppingName,
  setShoppingName,
  setEditing,
  editing = null,
  setMessage,
  runInventoryWorkflow,
  update,
  logMove,
  formRetry
}) {


  const isOpenDerivedRequirement = item =>
    item.auto &&
    !item.done &&
    (
      item.id.startsWith('auto:') ||
      item.id.startsWith('rez:')
    );

  const updateShopping = (mutator, onSuccess, retry) =>
    update(d => {
      if (!supabase) {
        if (hasExpiredShoppingDismissal(d, Date.now())) {
          syncAutoShopping(d, { preserveCompleted: true });
        }

        mutator(d);
        return;
      }

      const projected = projectShoppingState(d);

      const legacyIds = new Map(
        d.shopping.filter(isLegacyShoppingPurchase)
          .map(item => ['bought:legacy:' + item.id, item.id])
      );

      const storageId = item =>
        legacyIds.get(item.id) ?? item.id;

      const before = new Map(
        projected.shopping
          .filter(item => !isOpenDerivedRequirement(item))
          .map(item => [storageId(item), JSON.stringify(item)])
      );

      mutator(projected);

      const after = new Map(
        projected.shopping
          .filter(item => !isOpenDerivedRequirement(item))
          .map(item => [storageId(item), item])
      );

      // Remove only decisions explicitly removed by the mutation.
      // Do not delete unrelated legacy generated records.
      d.shopping = d.shopping.filter(item =>
        !before.has(item.id) || after.has(item.id)
      );

      // Persist new or changed decisions, not calculated needs.
      for (const [id, item] of after) {
        if (before.get(id) === JSON.stringify(item)) continue;

        // Legacy history can be removed but never rewritten
        // using a projection-only identifier.
        if (id !== item.id) {
          throw new Error('Cannot rewrite projected purchase history.');
        }

        const index = d.shopping.findIndex(
          stored => stored.id === id
        );

        if (index < 0) {
          d.shopping.push(item);
        } else {
          d.shopping[index] = item;
        }
      }
    }, onSuccess, retry);

  const addShopping = e => {
    e.preventDefault();
    const name = shoppingName.trim();
    if (!name) return;
    return update(d => d.shopping.push({ id: crypto.randomUUID(), name, done: false, qty: 1 }),
      () => setShoppingName(''), formRetry('add-shopping', name));
  };

  const toggleShopping = id => {
    const data = dataRef.current;
    const current =
      supabase || hasExpiredShoppingDismissal(data, Date.now())
        ? projectShoppingState(data)
        : data;

    const item = selectShoppingItems(current)
      .find(x => x.id === id);

    if (!item || (item.stockId && item.done)) {
      return false;
    }

    const checked = !isShoppingCompleted(item);

    return updateShopping(d => {
      setShoppingChecked(d, id, checked);
    }, undefined, formRetry('check-shopping-' + id, checked));
  };

  const registerShoppingPurchase = id => {
    const currentData = dataRef.current;

    const stored = currentData.shopping.find(
      item => item.id === id
    );

    const shopping =
      supabase || hasExpiredShoppingDismissal(currentData, Date.now())
        ? selectShoppingItems(
            projectShoppingState(currentData)
          ).find(item => item.id === id)
        : stored;

    if (!shopping?.stockId || shopping.done) return false;

    const stock = currentData.stock.find(
      item => item.id === shopping.stockId
    );

    const quantity = Number(shopping.qty);

    if (
      !stock ||
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      quantity > Number.MAX_SAFE_INTEGER
    ) {
      setMessage('Ung\u00fcltiger Einkauf. Bitte Bestand pr\u00fcfen.');
      return false;
    }

    if (supabase) {
      // Preserve compatibility with legacy linked manual entries.
      if (
        !shopping.auto ||
        shopping.id !== 'auto:' + stock.id
      ) {
        if (!matchesShoppingPurchase(stored, shopping)) {
          setMessage('Einkaufsliste wurde aktualisiert.');
          return false;
        }

        return runInventoryWorkflow(
          'set_shopping_done',
          { shopping: stored, done: true }
        );
      }

      const expected = {
        closed: Number(stock.closed),
        opened: Number(stock.opened),
        min: Number(stock.min ?? 0),
        unit: stock.unit
      };

      if (
        [expected.closed, expected.opened, expected.min]
          .some(value =>
            !Number.isFinite(value) ||
            value < 0 ||
            value > Number.MAX_SAFE_INTEGER
          ) ||
        typeof expected.unit !== 'string' ||
        !expected.unit.trim() ||
        expected.closed + quantity > Number.MAX_SAFE_INTEGER
      ) {
        setMessage('Ung\u00fcltiger Bestand. Bitte Produkt pr\u00fcfen.');
        return false;
      }

      return runInventoryWorkflow(
        'confirm_shopping_purchase',
        {
          stockId: stock.id,
          quantity,
          expected
        }
      );
    }

    return updateShopping(d => {
      const item = d.shopping.find(x => x.id === id);

      if (!item?.stockId || item.done) return;

      const target = d.stock.find(x => x.id === item.stockId);
      const amount = Number(item.qty);

      if (!target || !Number.isFinite(amount) || amount <= 0) {
        return;
      }

      target.closed = Number(target.closed) + amount;
      item.done = true;
      removeShoppingCheck(d, id);

      if (item.auto && id === "auto:" + target.id) {
        item.requirementId = id;
        item.id = 'bought:' + crypto.randomUUID();
        item.unit = target.unit;
        item.purchasedAt = new Date().toISOString();
      }

      logMove(
        d, target, 'in', amount,
        'Eingekauft (Einkaufsliste)', 'stock'
      );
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

      assertFormUnchanged(
        editing, 'shopping', id, it
      );

      if (!it) return;
      it.name = f.name.trim() || it.name;
      it.qty = Math.max(1, Math.round(num(f.qty)) || 1);
    }, () => setEditing(null), formRetry('edit-shopping-' + id, f));
  };

  const clearDone = () =>
    updateShopping(d => {
      for (const item of selectShoppingItems(d)) {
        if (!isShoppingCompleted(item)) continue;

        if (item.auto && !item.done) {
          dismissShoppingRequirement(d, item.id);
        } else {
          d.shopping = d.shopping.filter(x => x.id !== item.id);
          removeShoppingCheck(d, item.id);
        }
      }
    });

  function offerMissing(res) {
    let msg = res.used.length
      ? 'Aus dem Vorrat abgebucht: ' + res.used.join(', ') + '.'
      : '';

    if (res.review?.length) {
      msg += ' Nicht abgebucht (bitte prüfen): ' + res.review.join(', ') + '.';
    }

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

  // Cooking is a completed real-world event, even when stock was not recorded.
  // Never create a new shopping decision for ingredients already used.
  function reportCookingResult(res) {
    const messages = ['Gekocht gespeichert.'];
    if (res.used?.length) messages.push('Aus dem Vorrat abgebucht: ' + res.used.join(', ') + '.');
    const notDeducted = [...(res.review ?? []), ...(res.missing ?? []).map(item => `${item.name} ×${item.qty}`)];
    if (notDeducted.length) {
      messages.push('Nicht aus dem Vorrat abgebucht: ' + [...new Set(notDeducted)].join(', ') + '.');
    }
    setMessage(messages.join(' '));
  }

  const deleteItem = id => updateShopping(d => {

    if (!dismissShoppingRequirement(d, id)) {
      d.shopping = d.shopping.filter(s => s.id !== id);
    }
    removeShoppingCheck(d, id);
  });

  const restoreItem = id => update(d => {
    restoreShoppingRequirement(d, id);
  });

  const addMissingRecipeIngredients = selectedKeys => update(d => addPlannedShortages(d, selectedKeys),
    () => setMessage('Fehlende Zutaten wurden übernommen.'));

  return {
    addMissingRecipeIngredients,
    addShopping,
    toggleShopping,
    registerShoppingPurchase,
    changeQty,
    saveShopping,
    clearDone,
    deleteItem,
    restoreItem,
    offerMissing,
    reportCookingResult
  };
}
