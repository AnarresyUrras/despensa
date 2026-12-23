import { today } from '../../utils/dates.js';
import {
  isNormalizedRestockItem, normalizedRestockCheck, normalizedRestockPurchaseRemaining,
  normalizedRestockUnit, prepareNormalizedRestockMutation
} from '../../domain/normalizedRestockShopping.js';
import { canHideShoppingSuggestion, isShoppingVisibilityPayload } from '../../domain/normalizedShoppingVisibility.js';
import { selectResolvedStock } from '../../domain/normalizedHousehold.js';
import { clearableShoppingBatch, isNormalizedShoppingCleanup } from '../../domain/normalizedShoppingCleanup.js';
import { isManualShoppingEdit, isManualShoppingRemoval, isRemovableRecipeShortage, isValidManualShoppingQty } from '../../domain/normalizedManualShoppingEdit.js';
import { isManualShoppingCheckable, isManualShoppingCheck } from '../../domain/normalizedManualShoppingCheck.js';
import { isManualShoppingAdd } from '../../domain/normalizedManualShopping.js';
import { defaultFormatters, defaultTranslator } from '../../i18n/index.js';
import { shoppingNumber } from './shoppingPresentation.js';
import { normalizedRecipePurchaseRemaining, prepareNormalizedRecipePurchase } from '../../domain/normalizedRecipePurchase.js';
import { applyReviewedShoppingPurchase, prepareReviewedShoppingPurchase, reviewedPurchaseRemaining } from '../../domain/reviewedShoppingPurchase.js';
import { assertFormUnchanged } from '../../services/outbox/outboxReview.js';
import { plannedIntentsPlan, recommendationIntentPlan } from './linkedRecipeShopping.js';
import { addPlannedShortages } from './recipeShortageShopping.js';
import { applyRecommendationShopping, prepareRecommendationShopping } from './recommendationShopping.js';
import { num } from '../../utils/numbers.js';
import {
  dismissShoppingRequirement,
  restoreShoppingRequirement,
  removeShoppingCheck,
  setShoppingChecked,
  selectShoppingItems,
  isShoppingCompleted,
  projectShoppingState,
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
  formRetry,
  t = defaultTranslator.t,
  formats = defaultFormatters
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
    if (supabase && dataRef.current.storageVersion === 2) {
      const payload = { name };
      if (!isManualShoppingAdd(payload)) {
        setMessage(t('shopping.add.invalidName'));
        return false;
      }
      return runInventoryWorkflow('add_normalized_manual_shopping_item', payload, () => {
        setShoppingName(previous => previous.trim() === name ? '' : previous);
      });
    }
    return update(d => d.shopping.push({ id: crypto.randomUUID(), name, done: false, qty: 1 }),
      () => setShoppingName(''), formRetry('add-shopping', name));
  };

  const toggleShopping = id => {
    const data = dataRef.current;
    if (supabase && data.storageVersion === 2) {
      const expected = data.shopping.find(item => item.id === id);
      if (isNormalizedRestockItem(expected)) {
        const expectedCheck = normalizedRestockCheck(data, id);
        const checked = !selectShoppingItems(data).find(item => item.id === id)?.checked;
        try {
          const restock = prepareNormalizedRestockMutation(data, { mode: 'check', shopping: expected, expectedCheck, checked });
          return runInventoryWorkflow('mutate_normalized_restock_shopping_item', restock);
        } catch {
          setMessage(t('shopping.action.purchaseChanged'));
          return false;
        }
      }
      const payload = { id, expected, checked: isRemovableRecipeShortage(expected) ? expected.cartChecked !== true : expected?.done === false };
      if (!isManualShoppingCheck(payload)) {
        setMessage(t('shopping.row.checkManualOnly'));
        return false;
      }
      return runInventoryWorkflow('set_normalized_manual_shopping_checked', payload);
    }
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

  const registerReviewedShoppingPurchase = (payload, operationId, onSaved) => {
    if (dataRef.current.storageVersion === 2) {
      if (payload?.mode === 'purchase' && isNormalizedRestockItem(payload.shopping)) {
        let reviewed;
        try {
          reviewed = prepareNormalizedRestockMutation(dataRef.current, payload);
        } catch {
          setMessage(t('shopping.action.purchaseChanged'));
          return false;
        }
        return runInventoryWorkflow('mutate_normalized_restock_shopping_item', reviewed, () => {
          const remaining = normalizedRestockPurchaseRemaining(reviewed.shopping, reviewed.packages);
          setMessage(remaining > 0
            ? t('shopping.action.purchaseRemaining', { count: shoppingNumber(formats, remaining),
              unit: t('spending.unit.' + normalizedRestockUnit(reviewed.shopping.unit)) })
            : t('shopping.action.purchaseRemoved'));
          onSaved?.();
        }, [], operationId);
      }
      let reviewed;
      try {
        reviewed = prepareNormalizedRecipePurchase(dataRef.current, payload);
      } catch {
        setMessage(t('shopping.action.purchaseChanged'));
        return false;
      }
      return runInventoryWorkflow('confirm_normalized_recipe_purchase', reviewed, () => {
        const remaining = normalizedRecipePurchaseRemaining(reviewed.shopping, reviewed.target, reviewed.packages, reviewed.packageDetails);
        setMessage(remaining > 0
          ? t('shopping.action.purchaseRemaining', { count: shoppingNumber(formats, remaining), unit: reviewed.shopping.unit })
          : t('shopping.action.purchaseRemoved'));
        onSaved?.();
      }, [], operationId);
    }
    let reviewed;
    try {
      reviewed = prepareReviewedShoppingPurchase(dataRef.current,
        { ...payload.target, shopping: payload.shopping, packages: payload.packages });
    } catch {
      setMessage(t('shopping.action.purchaseChanged'));
      return false;
    }
    const saved = () => {
      const remaining = reviewedPurchaseRemaining(reviewed.shopping, reviewed.target, reviewed.packages);
      const params = {
        count: shoppingNumber(formats, reviewed.packages), unit: reviewed.target.unit, name: reviewed.target.name
      };
      setMessage(remaining > 0 ? t('shopping.action.stockRemaining', {
        ...params, remaining: shoppingNumber(formats, remaining), remainingUnit: reviewed.shopping.unit || reviewed.target.unit
      }) : t('shopping.action.stockRemoved', params));
      onSaved?.();
    };
    if (supabase) return runInventoryWorkflow('confirm_reviewed_shopping_purchase', reviewed, saved, [], operationId);
    return update(d => applyReviewedShoppingPurchase(d, reviewed, operationId), saved);
  };

  const editNormalizedShopping = (id, expected, name, qty, onSuccess) => {
    if (!isManualShoppingCheckable(expected) || expected.id !== id || expected.done) {
      setMessage(t('shopping.edit.manualOnly'));
      return false;
    }
    if (!isManualShoppingAdd({ name })) {
      setMessage(t('shopping.add.invalidName'));
      return false;
    }
    if (!isValidManualShoppingQty(qty)) {
      setMessage(t('shopping.edit.invalidQty'));
      return false;
    }
    if (expected.name === name && expected.qty === qty) {
      onSuccess?.();
      return true;
    }
    const payload = { id, expected, name, qty };
    if (!isManualShoppingEdit(payload)) return false;
    return runInventoryWorkflow('edit_normalized_manual_shopping_item', payload, onSuccess);
  };

  const changeQty = (id, delta) => {
    const data = dataRef.current;
    if (supabase && data.storageVersion === 2) {
      const expected = data.shopping.find(item => item.id === id);
      return editNormalizedShopping(id, expected, expected?.name, Math.max(1, (expected?.qty ?? 0) + delta));
    }
    return update(d => {
      const it = d.shopping.find(s => s.id === id);
      if (it) it.qty = Math.max(1, (Number(it.qty) || 1) + delta);
    });
  };

  const saveShopping = (id, f) => {
    const data = dataRef.current;
    if (supabase && data.storageVersion === 2) {
      const current = data.shopping.find(item => item.id === id);
      try {
        if (!editing) throw new Error('No shopping edit');
        assertFormUnchanged(editing, 'shopping', id, current);
      } catch {
        setMessage(t('shopping.edit.conflict'));
        return false;
      }
      return editNormalizedShopping(id, editing.original, f.name.trim(),
        Number(String(f.qty ?? '').replace(',', '.')),
        () => setEditing(previous => previous === editing ? null : previous));
    }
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

  const clearDone = () => {
    const data = dataRef.current;
    if (supabase && data.storageVersion === 2) {
      const payload = { items: clearableShoppingBatch(data.shopping) };
      if (!isNormalizedShoppingCleanup(payload)) return false;
      const count = shoppingNumber(formats, payload.items.length);
      if (!confirm(t('shopping.cleanup.confirm', { count }))) return false;
      return runInventoryWorkflow('clear_normalized_completed_shopping_items', payload,
        () => setMessage(t('shopping.cleanup.saved', { count })));
    }
    return updateShopping(d => {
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

  };

  const portionAmount = item => t('recipes.result.amount', { name: item.name, count: shoppingNumber(formats, item.qty) });

  function offerMissing(res) {
    let msg = res.used.length
      ? t('recipes.result.deducted', { names: res.used.join(', ') })
      : '';

    if (res.review?.length) {
      msg += t('recipes.result.check', { names: res.review.join(', ') });
    }

    if (res.missing.length) {
      const txt = res.missing.map(portionAmount).join(', ');
      if (confirm(t('recipes.result.offerShopping', { names: txt }))) {
        update(d => {
          for (const m of res.missing) {
            const ex = d.shopping.find(x => !x.done && !x.auto && x.name === m.name);
            if (ex) ex.qty = (Number(ex.qty) || 1) + m.qty;
            else d.shopping.push({
              id: crypto.randomUUID(), name: m.name, done: false, qty: m.qty
            });
          }
        }, () => setMessage((msg + t('recipes.result.added')).trim()));
        return;
      } else {
        msg += t('recipes.result.missing', { names: txt });
      }
    }
    if (msg) setMessage(msg.trim());
  }

  // Cooking is a completed real-world event, even when stock was not recorded.
  // Never create a new shopping decision for ingredients already used.
  function reportCookingResult(res) {
    const messages = [t('recipes.result.saved')];
    if (res.used?.length) messages.push(t('recipes.result.deducted', { names: res.used.join(', ') }));
    const notDeducted = [...(res.review ?? []), ...(res.missing ?? []).map(portionAmount)];
    if (notDeducted.length) {
      messages.push(t('recipes.result.notDeducted', { names: [...new Set(notDeducted)].join(', ') }));
    }
    setMessage(messages.join(' '));
  }

  const deleteItem = id => {
    const data = dataRef.current;
    if (supabase && data.storageVersion === 2) {
      if (id.startsWith('auto:') || id.startsWith('rez:')) {
        // The UI projects normalized stock with product metadata resolved. Match
        // that projection here; raw placements do not have a name or unit.
        const stock = selectResolvedStock(data);
        const item = selectShoppingItems(projectShoppingState({ ...data, stock })).find(entry => entry.id === id);
        if (!canHideShoppingSuggestion(item)) {
          setMessage(t('shopping.dismissed.refresh'));
          return false;
        }
        return runInventoryWorkflow('set_normalized_shopping_suggestion_visibility', { id, hidden: true, name: item.name, qty: item.qty });
      }
      const expected = data.shopping.find(item => item.id === id);
      const payload = { id, expected };
      if (!isManualShoppingRemoval(payload)) {
        setMessage(t('shopping.remove.manualOnly'));
        return false;
      }
      if (!confirm(t('shopping.remove.confirm', { name: expected.name }))) return false;
      return runInventoryWorkflow('delete_normalized_manual_shopping_item', payload);
    }
    return updateShopping(d => {
      if (!dismissShoppingRequirement(d, id)) {
        d.shopping = d.shopping.filter(s => s.id !== id);
      }
      removeShoppingCheck(d, id);
    });
  };

  const restoreItem = decisionId => {
    const data = dataRef.current;
    if (supabase && data.storageVersion === 2) {
      const expected = data.shopping.find(item => item.id === decisionId);
      const payload = { id: expected?.dismissalFor, hidden: false, expected };
      if (!isShoppingVisibilityPayload(payload)) {
        setMessage(t('shopping.dismissed.refresh'));
        return false;
      }
      return runInventoryWorkflow('set_normalized_shopping_suggestion_visibility', payload);
    }
    return update(d => restoreShoppingRequirement(d, decisionId));
  };

  const addMissingRecipeIngredients = (selectedKeys, trackSlots = []) => {
    const onSuccess = () => setMessage(t('shopping.action.shortagesAdded'));
    const data = dataRef.current;
    if (data.storageVersion === 2) {
      const linked = plannedIntentsPlan(data, selectedKeys, trackSlots);
      if (!linked) return Promise.resolve(false);
      return runInventoryWorkflow('add_normalized_recipe_shortages', { linked }, onSuccess);
    }
    return update(d => addPlannedShortages(d, selectedKeys), onSuccess);
  };

  const addRecommendedShortages = ({ mealId, servings, entries, stop = false }) => {
    const data = dataRef.current;
    const request = { mealId, servings, day: today() };
    if (data.storageVersion === 2) {
      const linked = recommendationIntentPlan(data, mealId, servings, stop);
      if (!linked || JSON.stringify(linked.shopping) !== JSON.stringify(entries)) {
        setMessage(t('recipes.recommendations.changed'));
        return false;
      }
      return runInventoryWorkflow('add_normalized_recipe_shortages', { linked }, () => setMessage(t('shopping.action.shortagesAdded')));
    }
    const current = prepareRecommendationShopping(data, request);
    // Compare the exact reviewed rows (including expected snapshots) when the
    // user confirms. Changes since review require another explicit decision.
    if (!current.length || JSON.stringify(current) !== JSON.stringify(entries)) {
      setMessage(t('recipes.recommendations.changed'));
      return false;
    }
    const onSuccess = () => setMessage(t('shopping.action.shortagesAdded'));
    return update(d => applyRecommendationShopping(d, current), onSuccess);
  };

  return {
    addRecommendedShortages,
    addMissingRecipeIngredients,
    addShopping,
    toggleShopping,
    registerReviewedShoppingPurchase,
    changeQty,
    saveShopping,
    clearDone,
    deleteItem,
    restoreItem,
    offerMissing,
    reportCookingResult
  };
}
