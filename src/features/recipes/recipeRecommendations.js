import { convertIngredientQuantity } from './ingredientConversion.js';
import { normalizeIngredientName } from './ingredientMatching.js';
import { collectRecipeEquivalences, ingredientCandidates } from './recipeEquivalences.js';
import { getAvailableQuantity, normalizePackageMetadata } from '../inventory/stockPackageRules.js';
import { parseRecipeText } from './import/recipeTextImport.js';
import { isFreezerIngredient } from '../../domain/freezerItemType.js';
import { today } from '../../utils/dates.js';

const positive = value => Number.isFinite(value) && value > 0;
const servingsCount = value => Number.isSafeInteger(value) && value > 0;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const epsilon = quantity => Math.min(1e-8, quantity * Number.EPSILON * 8);

function daysBetween(day, expiry) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(expiry || '')) return null;
  const time = Date.parse(expiry + 'T00:00:00Z');
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== expiry) return null;
  return (time - Date.parse(day + 'T00:00:00Z')) / 86400000;
}

function pools(stock, day) {
  return stock.map(product => {
    const days = daysBetween(day, product.expiry);
    const explicitlyExcluded = ['readyMeal', 'other'].includes(product.usage);
    const excluded = days !== null && days < 0 || explicitlyExcluded;
    const available = getAvailableQuantity(product);
    const pack = normalizePackageMetadata(product);
    // Closed packages have known quantities even when the opened remainder
    // is an estimate. Never count an estimate as confirmed availability.
    const closed = pack.packSize === null ? 0 : Number(product.closed) * pack.packSize;
    const valid = ['known', 'partial'].includes(available.status);
    const knownClosed = valid && Number.isFinite(closed) ? closed : 0;
    const opened = valid && !available.estimated ? Math.max(0, available.quantity - knownClosed) : 0;
    return {
      product, days, excluded, explicitlyExcluded, unit: available.unit,
      closed: excluded ? 0 : knownClosed,
      opened: excluded ? 0 : opened,
      uncertain: !excluded && (!valid || available.status === 'partial' || available.estimated ||
        Boolean(product.expiry && days === null))
    };
  }).sort((a, b) =>
    (a.days ?? Infinity) - (b.days ?? Infinity) || Number(b.opened > 0) - Number(a.opened > 0) ||
    compare(a.product.id, b.product.id));
}

function requiredFor(ingredient, target, base) {
  if (!servingsCount(base) || !servingsCount(target)) return { required: null, unit: null };
  for (const unit of ['g', 'ml', 'Stk']) {
    const result = convertIngredientQuantity(ingredient, { qty: 1, unit }, target, base);
    if (result.status === 'converted' && (unit !== 'Stk' || Number.isSafeInteger(result.quantity))) {
      return { required: result.quantity, unit };
    }
  }
  return { required: null, unit: null };
}

function candidatesFor(ingredient, available, equivalences) {
  const name = normalizeIngredientName(ingredient.name);
  if (!name) return [];
  const ids = new Set(ingredientCandidates(ingredient, available.map(item => item.product), equivalences, name, normalizeIngredientName)
    .map(item => item.id));
  return available.filter(item => ids.has(item.product.id));
}

function consume(pool, amount) {
  const opened = Math.min(amount, pool.opened);
  pool.opened -= opened;
  const closed = Math.min(amount - opened, pool.closed);
  pool.closed -= closed;
  return { opened, closed };
}

// A small residual network ensures overlapping confirmed references and
// repeated ingredients cannot double-count any stock. The first paths use
// earliest expiry/opened contents; residual paths can reassign an allocation
// when another ingredient has fewer compatible choices.
function allocate(meal, target, available, equivalences, reserve = false) {
  const base = reserve && !servingsCount(meal.recipeServings) ? 1 : meal.recipeServings;
  const rows = (meal.recipeIngredients || []).map((ingredient, index) => {
    const candidates = candidatesFor(ingredient, available, equivalences);
    return { ingredient, index, candidates, ...requiredFor(ingredient, target, base) };
  });
  const supplies = available.flatMap(pool => pool.excluded || pool.product.expiry && pool.days === null ? [] :
    ['opened', 'closed'].filter(kind => positive(pool[kind])).map(kind => ({ pool, kind, amount: pool[kind] })));
  const source = 0, firstSupply = 1, firstRow = firstSupply + supplies.length, sink = firstRow + rows.length;
  const graph = Array.from({ length: sink + 1 }, () => []);
  function edge(from, to, capacity) {
    const forward = { to, capacity, reverse: graph[to].length };
    graph[from].push(forward);
    graph[to].push({ to: from, capacity: 0, reverse: graph[from].length - 1 });
    return forward;
  }
  supplies.forEach((supply, index) => { supply.edge = edge(source, firstSupply + index, supply.amount); });
  const rowEdges = rows.map(row => {
    if (row.required === null) return [];
    edge(firstRow + row.index, sink, row.required);
    return supplies.flatMap((supply, index) => supply.pool.unit === row.unit && row.candidates.includes(supply.pool)
      ? [{ supply, edge: edge(firstSupply + index, firstRow + row.index, row.required) }] : []);
  });
  // Augment finite positive paths until no compatible supply can meet any
  // remaining requirement; BFS is deterministic for the stable source order.
  for (;;) {
    const previous = Array(graph.length).fill(null);
    const queue = [source];
    previous[source] = { from: -1 };
    for (let i = 0; i < queue.length && previous[sink] === null; i++) {
      const from = queue[i];
      for (const [index, next] of graph[from].entries()) {
        if (previous[next.to] !== null || !positive(next.capacity)) continue;
        previous[next.to] = { from, index };
        queue.push(next.to);
      }
    }
    if (!previous[sink]) break;
    let amount = Infinity;
    for (let node = sink; node !== source; node = previous[node].from) {
      const { from, index } = previous[node];
      amount = Math.min(amount, graph[from][index].capacity);
    }
    for (let node = sink; node !== source; node = previous[node].from) {
      const { from, index } = previous[node];
      const next = graph[from][index];
      next.capacity -= amount;
      graph[node][next.reverse].capacity += amount;
    }
  }
  for (const supply of supplies) {
    const consumed = graph[supply.edge.to][supply.edge.reverse].capacity;
    supply.pool[supply.kind] = Math.max(0, supply.amount - consumed);
  }
  return rows.map(row => {
    const { candidates, required, unit } = row;
    let allocated = 0;
    const reasons = new Set();
    for (const { supply, edge: allocation } of rowEdges[row.index]) {
      const quantity = graph[allocation.to][allocation.reverse].capacity;
      if (!positive(quantity)) continue;
      allocated += quantity;
      if (supply.kind === 'opened') reasons.add('opened');
      if (supply.pool.days !== null && supply.pool.days <= 14) reasons.add(supply.pool.days <= 3 ? 'urgent' : 'soon');
    }
    const missing = required === null ? null : Math.max(0, required - allocated);
    const remaining = missing !== null && missing <= epsilon(required) ? 0 : missing;
    // An expired lot has known eligible quantity zero and can justify buying
    // fresh food. An explicitly non-ingredient identity requires review, not
    // a shopping recommendation for the excluded product.
    const uncertain = candidates.some(pool => pool.explicitlyExcluded || !pool.excluded && (pool.unit !== unit || pool.uncertain));
    const status = required === null ? 'review' : remaining === 0 ? 'available' : uncertain ? 'review' : 'short';
    if (reserve && status === 'review') {
      // Unknown requirements already in a cooking slot must not be promised
      // to another recipe: conservatively reserve matching eligible stock.
      for (const pool of candidates) if (!pool.excluded) { pool.opened = 0; pool.closed = 0; }
    }
    return { name: row.ingredient.name, required, unit,
      available: required === null ? null : required - remaining,
      missing: status === 'review' ? null : remaining, status, hasExcluded: candidates.some(pool => pool.excluded), reasons: [...reasons] };
  });
}

function reserveLegacy(meal, available, equivalences) {
  for (const ingredient of meal.ingredients || []) {
    const candidates = candidatesFor(ingredient, available, equivalences).filter(item => !item.excluded);
    // Legacy package-count requirements are not interchangeable with physical
    // units. Reserve exactly where possible, or all candidates if ambiguous.
    const count = Number(ingredient.qty);
    if (candidates.length === 1 && positive(count)) {
      const pool = candidates[0];
      const pack = normalizePackageMetadata(pool.product);
      if (pack.packSize !== null) { consume(pool, count * pack.packSize); continue; }
    }
    for (const pool of candidates) { pool.opened = 0; pool.closed = 0; }
  }
}

function recipeCost(rows, meal, offers) {
  if (!rows.length || rows.some(row => row.required === null)) return null;
  let cost = 0;
  for (const [index, row] of rows.entries()) {
    const ingredient = meal.recipeIngredients[index];
    const candidates = offers.filter(offer => ingredient.productId
      ? offer.id === ingredient.productId
      : normalizeIngredientName(offer.name) === normalizeIngredientName(ingredient.name) ||
        ingredient.catalogProductId === offer.id);
    // Only a unique priced product and known, compatible package metadata
    // qualify. Estimate the ingredient value, not a future checkout price.
    if (candidates.length !== 1) return null;
    const [offer] = candidates;
    const pack = normalizePackageMetadata({ packSize: offer.packSizeKnown === false ? null : offer.packSize, packUnit: offer.unit });
    if (pack.packUnit !== row.unit || !positive(offer.usualPrice)) return null;
    cost += row.required / pack.packSize * offer.usualPrice;
  }
  return Number.isFinite(cost) && cost <= Number.MAX_SAFE_INTEGER ? cost : null;
}

function preparationMinutes(meal) {
  // Current recipe storage has no authoritative preparation-duration field.
  // Read only explicitly labelled metadata in the saved text, never infer from steps.
  return meal.recipeText ? parseRecipeText(meal.recipeText).times.prepMinutes : null;
}

// Calculate a series of independent cooking intentions against one shared
// stock pool. Reservation-only sources consume availability without emitting
// shopping rows, so one product cannot cover two recipes.
export function allocateRecipeShoppingSources(sources, stock, recipes, day = today()) {
  const availability = pools(stock, day);
  const equivalences = collectRecipeEquivalences(recipes);
  return sources.map(({ meal, targetServings, reservationOnly }) => {
    if (!meal.recipeIngredients?.length) { reserveLegacy(meal, availability, equivalences); return []; }
    const useSavedAmounts = targetServings == null && !servingsCount(meal.recipeServings);
    return allocate(useSavedAmounts ? { ...meal, recipeServings: 1 } : meal,
      useSavedAmounts ? 1 : targetServings ?? meal.recipeServings, availability, equivalences, reservationOnly);
  });
}

export function recommendRecipes({ recipes = [], stock = [], cooks = [], offers = [], targetServings = null, day = today() }) {
  const saved = recipes.filter(meal => !isFreezerIngredient(meal));
  const equivalences = collectRecipeEquivalences(saved);
  const remaining = pools(stock, day);
  // Dated meal plans reserve prepared portions, not pantry ingredients. Only
  // the existing cooking slots reserve raw requirements in this calculation.
  const reservedRows = [];
  for (const cook of [...cooks].sort((a, b) => a.slot - b.slot || compare(a.id, b.id))) {
    const meal = saved.find(candidate => candidate.id === cook.mealId);
    if (!meal) continue;
    if (meal.recipeIngredients?.length) reservedRows.push(...allocate(meal, servingsCount(meal.recipeServings) ? meal.recipeServings : 1, remaining, equivalences, true));
    else reserveLegacy(meal, remaining, equivalences);
  }
  return saved.map(meal => {
    const target = targetServings ?? meal.recipeServings;
    // With no requested yield, the stored recipe quantities can still be
    // evaluated as one recipe even if its serving count was never recorded.
    // A user-requested scaled yield remains unknown without the original.
    const useSavedAmounts = targetServings === null && !servingsCount(meal.recipeServings);
    const rows = allocate(useSavedAmounts ? { ...meal, recipeServings: 1 } : meal,
      useSavedAmounts ? 1 : target, remaining.map(pool => ({ ...pool })), equivalences);
    const ready = rows.filter(row => row.status === 'available').length;
    const short = rows.filter(row => row.status === 'short').length;
    const review = rows.filter(row => row.status === 'review').length;
    const status = !rows.length || review ? 'review' : short ? 'partial' : 'ready';
    const reasonCounts = Object.fromEntries(['urgent', 'soon', 'opened'].map(reason =>
      [reason, rows.filter(row => row.reasons.includes(reason)).length]));
    const score = (rows.length ? 100 * ready / rows.length : 0) + 10 * reasonCounts.urgent + 5 * reasonCounts.soon + 3 * reasonCounts.opened;
    return { meal, target, rows, reservedRows, ready, short, review, status, score, reasonCounts,
      prepMinutes: preparationMinutes(meal), cost: recipeCost(rows, meal, offers) };
  });
}

export function rankRecommendations(entries, { sort = 'availability', status = '', maxMissing = '', maxMinutes = '' } = {}) {
  const statusOrder = { ready: 0, partial: 1, review: 2 };
  const ascendingKnown = (a, b) => a === null ? b === null ? 0 : 1 : b === null ? -1 : a - b;
  return entries.filter(entry => (!status || entry.status === status) &&
    (maxMissing === '' || entry.rows.length > 0 && entry.review === 0 && entry.short <= Number(maxMissing)) &&
    (maxMinutes === '' || entry.prepMinutes !== null && entry.prepMinutes <= Number(maxMinutes)))
    .sort((a, b) => (sort === 'cost' ? ascendingKnown(a.cost, b.cost) : sort === 'time'
      ? ascendingKnown(a.prepMinutes, b.prepMinutes) : sort === 'missing' ? Number(a.status === 'review') - Number(b.status === 'review') || a.short - b.short : 0) ||
      statusOrder[a.status] - statusOrder[b.status] || b.score - a.score ||
      compare(normalizeIngredientName(a.meal.name), normalizeIngredientName(b.meal.name)) || compare(a.meal.id, b.meal.id));
}
