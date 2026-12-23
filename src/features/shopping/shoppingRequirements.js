import { resolveStock } from '../inventory/stockRules.js';
import { normName } from '../../utils/names.js';

// Zutaten, die für die Wochenrezepte gebraucht werden
export function computeNeeds(d) {
  const byStock = new Map();
  const free = new Map();

  for (const c of d.cooks || []) {
    const m = d.freezerMeals.find(x => x.id === c.mealId);
    if (!m || (Array.isArray(m.recipeIngredients) && m.recipeIngredients.length > 0)) continue;
    for (const ing of m.ingredients || []) {
      const qty = Number(ing.qty) || 1;
      const st = resolveStock(d.stock, ing);
      if (st) {
        const e = byStock.get(st.id) || { need: 0, recipes: new Set() };
        e.need += qty;
        e.recipes.add(m.name);
        byStock.set(st.id, e);
      } else if (normName(ing.name)) {
        const key = normName(ing.name);
        const e = free.get(key) || { name: ing.name.trim(), need: 0, recipes: new Set() };
        e.need += qty;
        e.recipes.add(m.name);
        free.set(key, e);
      }
    }
  }
  return { byStock, free };
}

/* Automatische Einkaufsliste: Mindestbestand + fehlende Zutaten der Wochenrezepte.
   Feste IDs (auto:<stockId> bzw. rez:<name>), damit zwei Geräte keine Duplikate erzeugen. */

export const DISMISSAL_DURATION_MS = 24 * 60 * 60 * 1000;

export function isShoppingDismissal(item) {
  return typeof item.dismissalFor === 'string' &&
    item.id === 'dismiss:' + item.dismissalFor;
}


export function isShoppingCheck(item) {
  return typeof item.checkedFor === 'string' &&
    item.id === 'check:' + item.checkedFor;
}

export function removeShoppingCheck(d, id) {
  d.shopping = d.shopping.filter(
    item => item.id !== 'check:' + id
  );
}


export function getShoppingUnit(d, item) {
  if (!item) return null;

  if (item.id.startsWith('restock:')) return item.unit || null;

  if (item.stockId && !item.done) {
    const stock = d.stock.find(
      entry => entry.id === item.stockId
    );

    return stock?.unit || null;
  }

  return item.unit || null;
}

function isLegacyFreeCompletion(item) {
  return item.auto === true && item.done === true &&
    !item.stockId && item.id.startsWith('rez:');
}

function isInvalidatedDecision(item) {
  return item.invalidated === true &&
    (isShoppingCheck(item) || isLegacyFreeCompletion(item));
}

function isValidCheck(check, item, d) {
  return !!check &&
    !isInvalidatedDecision(check) &&
    !!item &&
    !item.done &&
    Number.isFinite(Number(check.qty)) &&
    Number(check.qty) >= Number(item.qty) &&
    (check.unit ?? null) === getShoppingUnit(d, item);
}

export function isShoppingCompleted(item) {
  return item.done === true || item.checked === true;
}

export function selectShoppingItems(d) {
  const checks = new Map(
    d.shopping.filter(isShoppingCheck)
      .map(item => [item.checkedFor, item])
  );

  return d.shopping
    .filter(item =>
      !isShoppingDismissal(item) && !isShoppingCheck(item) &&
      !isInvalidatedDecision(item)
    )
    .map(item => ({
      ...item,
      unit: getShoppingUnit(d, item),
      checked: (item.id.startsWith('physical-manual:') && !item.done && item.cartChecked === true) || isValidCheck(checks.get(item.id), item, d)
    }));
}

export function setShoppingChecked(d, id, checked) {
  const item = d.shopping.find(x => x.id === id);

  if (
    !item ||
    isShoppingDismissal(item) ||
    isShoppingCheck(item)
  ) {
    return false;
  }

  // A confirmed purchase must never be reversed by a checkbox.
  if (item.stockId && item.done) return false;

  if ((!item.auto && !item.stockId) || item.done) {
    item.done = checked;
    return true;
  }

  removeShoppingCheck(d, id);

  if (checked) {
    d.shopping.push({
      id: 'check:' + id,
      checkedFor: id,
      decisionToken: crypto.randomUUID(),
      name: item.name,
      qty: item.qty,
      unit: getShoppingUnit(d, item),
      auto: true,
      done: false
    });
  }

  return true;
}

export function dismissShoppingRequirement(d, id, now = Date.now()) {
  const item = d.shopping.find(x => x.id === id);

  if (
    !item?.auto ||
    item.done ||
    isShoppingDismissal(item)
  ) {
    return false;
  }

  const decisionId = 'dismiss:' + id;

  d.shopping = d.shopping.filter(
    x => x.id !== id && x.id !== decisionId && x.id !== 'check:' + id
  );

  d.shopping.push({
    id: decisionId,
    dismissalFor: id,
    dismissedUntil: now + DISMISSAL_DURATION_MS,
    name: item.name,
    auto: true,
    done: false,
    qty: 1
  });

  return true;
}

export function restoreShoppingRequirement(d, decisionId) {
  d.shopping = d.shopping.filter(
    item => !isShoppingDismissal(item) || item.id !== decisionId
  );
}

/**
 * Calculate automatic shopping requirements without modifying
 * household data or applying persisted user decisions.
 */
export function deriveShoppingRequirements(d) {
  const { byStock, free } = computeNeeds(d);
  const items = [];

  for (const stock of d.stock) {
    const min = Number(stock.min) || 0;
    const total =
      Number(stock.closed || 0) +
      Number(stock.opened || 0);

    const recipe = byStock.get(stock.id);
    const recipeNeed = recipe?.need ?? 0;
    const quantity = Math.max(0, recipeNeed + min - total);

    if (quantity <= 0) continue;

    const reasons = [];

    if (recipeNeed > 0) {
      reasons.push(
        'Rezept: ' + [...recipe.recipes].join(', ')
      );
    }

    if (min > 0 && total - recipeNeed < min) {
      reasons.push('Mindestbestand');
    }

    items.push({
      id: 'auto:' + stock.id,
      name: stock.name,
      done: false,
      qty: quantity,
      stockId: stock.id,
      auto: true,
      note: reasons.join(' \u00b7 ')
    });
  }

  for (const [key, ingredient] of free) {
    items.push({
      id: 'rez:' + key,
      name: ingredient.name,
      done: false,
      qty: ingredient.need,
      auto: true,
      note: 'Rezept: ' + [...ingredient.recipes].join(', ')
    });
  }

  return items;
}

/**
 * Compatibility adapter for the existing persisted shopping
 * model. Keep calculation and user decisions independent.
 */
export function isLegacyShoppingPurchase(item) {
  return item.auto === true &&
    item.done === true &&
    !!item.stockId &&
    item.id === 'auto:' + item.stockId;
}

export function syncAutoShopping(d, {
  preserveCompleted = false,
  now = Date.now()
} = {}) {
  // Server-invalidated decisions remain stored as tombstones, but never
  // participate in the visible projection. Local recalculation can discard them.
  d.shopping = d.shopping.filter(item => !isInvalidatedDecision(item));

  // Legacy completed stock entries represent historical purchases.
  // Their original requirement identifiers must remain available.
  d.shopping = d.shopping.map(item =>
    isLegacyShoppingPurchase(item)
      ? {
          ...item,
          id: 'bought:legacy:' + item.id,
          requirementId: item.id
        }
      : item
  );

  const requirements = deriveShoppingRequirements(d);

  const requiredIds = new Set(
    requirements.map(item => item.id)
  );

  const stockIds = new Set(
    d.stock.map(stock => stock.id)
  );

  const stockRequirementIds = new Set(
    d.stock.map(stock => 'auto:' + stock.id)
  );

  d.shopping = d.shopping.filter(item =>
    !isShoppingDismissal(item) || item.dismissedUntil > now
  );

  const dismissed = new Set(
    d.shopping.filter(isShoppingDismissal)
      .map(item => item.dismissalFor)
  );

  d.shopping = d.shopping.filter(item =>
    isShoppingDismissal(item) || !dismissed.has(item.id)
  );

  // Remove open requirements that are already covered.
  d.shopping = d.shopping.filter(item =>
    !stockRequirementIds.has(item.id) ||
    requiredIds.has(item.id) ||
    item.done
  );

  for (const requirement of requirements) {
    if (dismissed.has(requirement.id)) continue;

    const item = d.shopping.find(
      entry => entry.id === requirement.id
    );

    if (!item) {
      d.shopping.push(requirement);
      continue;
    }

    const isStockRequirement =
      requirement.id.startsWith('auto:');

    // A legacy free-ingredient completion is only a check, not a purchase.
    // Reopen the full requirement when its checked quantity is insufficient.
    if (isLegacyFreeCompletion(item) &&
        (!Number.isFinite(Number(item.qty)) || Number(item.qty) < requirement.qty)) {
      item.done = false;
    }

    if (
      item.done &&
      (preserveCompleted || !isStockRequirement)
    ) {
      continue;
    }

    if (isStockRequirement) {
      item.done = false;
    }

    item.qty = requirement.qty;
    item.name = requirement.name;
    item.note = requirement.note;
  }

  d.shopping = d.shopping.filter(item => {
    if (isShoppingDismissal(item)) return true;
    if (isShoppingCheck(item)) return true;
    if (!item.auto) return true;
    if (item.id.startsWith('rez:')) {
      return requiredIds.has(item.id);
    }
    if (preserveCompleted && item.done) return true;

    return item.done || stockIds.has(item.stockId);
  });

  // A larger or resolved requirement invalidates its old check.
  const visibleById = new Map(
    d.shopping
      .filter(item => !isShoppingCheck(item) && !isShoppingDismissal(item))
      .map(item => [item.id, item])
  );

  d.shopping = d.shopping.filter(item =>
    !isShoppingCheck(item) ||
    isValidCheck(item, visibleById.get(item.checkedFor), d)
  );
}


/**
 * Calculate the visible shopping state from a confirmed snapshot.
 * Generated requirements are not written back by this function.
 */
export function projectShoppingState(d, now = Date.now()) {
  const projection = {
    ...d,
    shopping: d.shopping.map(item => ({ ...item }))
  };

  syncAutoShopping(projection, {
    preserveCompleted: true,
    now
  });

  return projection;
}

/**
 * The existing atomic purchase workflow requires a persisted
 * shopping entry matching the currently calculated requirement.
 */
export function matchesShoppingPurchase(stored, current) {
  return !!stored &&
    !!current &&
    !stored.done &&
    !current.done &&
    stored.id === current.id &&
    !!stored.stockId &&
    stored.stockId === current.stockId &&
    Number.isFinite(Number(current.qty)) &&
    Number(current.qty) > 0 &&
    Number(stored.qty) === Number(current.qty);
}


export function hasExpiredShoppingDismissal(d, now) {
  return d.shopping.some(item =>
    isShoppingDismissal(item) &&
    Number(item.dismissedUntil) <= now
  );
}

// A checked linked entry is still pending until its purchase is confirmed.
export function hasRestockShoppingItem(items, product) {
  return items.some(item => !item.done && (
    item.stockId === product.id || (!item.stockId &&
      (product.productId && item.productId
        ? item.productId === product.productId
        : normName(item.name) === normName(product.name)) &&
      (!item.unit || item.unit === product.unit || item.unit === product.stockUnit))
  ));
}
