import { recipeSpoonMeasure } from '../recipes/recipeSpoonMeasure.js';
import { gramsForPreparedVolume } from '../../domain/preparedYield.js';
import { shiftMonth } from '../../utils/dates.js';
import { normalizePackageMetadata, getAvailableQuantity } from '../../domain/stockPackageRules.js';
import { isFreezerIngredient } from '../../domain/freezerItemType.js';
import { explicitRecipePackageMeasure, isRecipeAverageCountUnit, recipePieceQuantity } from '../recipes/recipePackageMeasure.js';
import { parseQuantity } from '../recipes/ingredientConversion.js';
import { excludesRecipeCost } from '../recipes/recipeCostExclusions.js';

export const EMPTY_BUDGET = Object.freeze({ monthly: {}, mealCents: null, basket: [], waste: [] });
export const PRICE_MAX_AGE = 90;
const units = new Set(['g', 'ml', 'pieces']);
const validDate = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(date) &&
  Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
export const validRange = (from, to) => validDate(from) && validDate(to) && from <= to;
const safe = value => Number.isSafeInteger(value);
const money = value => Number.isFinite(value) && safe(Math.round(value)) ? Math.round(value) : null;
const dateNumber = date => Date.parse(date + 'T00:00:00Z');
const age = (date, cutoff) => (dateNumber(cutoff) - dateNumber(date)) / 86400000;
export const budgetMonthRange = month => ({
  from: month + '-01',
  to: new Date(dateNumber(shiftMonth(month, 1) + '-01') - 86400000).toISOString().slice(0, 10)
});

export function parseBudgetCents(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  if (!/^\d{1,7}(?:[.,]\d{1,2})?$/u.test(text)) throw new TypeError('Invalid currency');
  const [whole, fraction = ''] = text.replace(',', '.').split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

// Header is the cash ledger. Expense-only and migrated totals are not repeated
// as lines. Global coupons are a separate adjustment, not fictional reductions
// of product observations; category names are today's classification.
export const EXPENSE_GROUPS = Object.freeze(['food', 'pets', 'household', 'other']);
export const expenseClassificationKey = (purchaseId, lineId = null) => JSON.stringify([purchaseId, lineId]);
const explicitGroup = (map, id) => Object.hasOwn(map ?? {}, id) && EXPENSE_GROUPS.includes(map[id]) ? map[id] : 'unclassified';
export const productExpenseGroup = (product, classification) => product?.categoryId == null
  ? 'unclassified' : explicitGroup(classification?.categories, product.categoryId);

export function aggregateBudgetPurchases(data, purchases, from, to, classification) {
  if (!validRange(from, to)) return null;
  const categoryById = new Map((data.categories ?? []).map(x => [x.id, x.name]));
  const productById = new Map((data.products ?? []).map(x => [x.id, x]));
  const retailerById = new Map((data.retailers ?? []).map(x => [x.id, x.name]));
  const categories = new Map();
  const shops = new Map();
  const rows = [], detailRows = [];
  const groupTotals = new Map(), products = new Map();
  function detail(purchase, shop, { lineId = null, name, categoryId = null, productId = null, amountCents, coupon = false, isLine = false, ...rest }) {
    const key = expenseClassificationKey(purchase.id, lineId);
    const identifiable = typeof purchase.id === 'string' && purchase.id.trim() !== '' &&
      (!isLine || (typeof lineId === 'string' && lineId.trim() !== ''));
    const group = coupon ? 'coupon' : categoryId ? explicitGroup(classification?.categories, categoryId)
      : identifiable ? explicitGroup(classification?.expenses, key) : 'unclassified';
    const category = coupon ? 'coupon' : categoryId ?? 'unclassified';
    const productKey = productId ?? (coupon ? 'coupon' : 'unclassified');
    const productName = productById.get(productId)?.name ?? '';
    detailRows.push({ key, purchaseId: purchase.id, lineId, date: purchase.date, shop, name, categoryId: category,
      productId: productKey, group, amountCents, canClassifyExpense: !coupon && !categoryId && identifiable, ...rest });
    add(groupTotals, group, '', amountCents);
    add(products, productKey, productName, amountCents);
  }
  let totalCents = 0, savingsCents = 0, incomplete = 0;
  function add(map, id, label, amount) {
    const current = map.get(id) ?? { id, label, amountCents: 0 };
    current.amountCents += amount;
    map.set(id, current);
  }
  for (const purchase of purchases) {
    if (!validDate(purchase.date) || purchase.date < from || purchase.date > to) continue;
    const total = safe(purchase.totalCents) ? purchase.totalCents : money(Number(purchase.price) * Number(purchase.qty) * 100);
    if (total === null) { incomplete++; continue; }
    totalCents += total;
    const shopName = retailerById.get(purchase.retailerId) ?? (purchase.store || purchase.shop || '');
    add(shops, shopName, shopName, total);
    const lines = purchase.lines ?? [];
    const lineSum = lines.reduce((sum, line) => sum + line.amountCents, 0);
    const coupon = purchase.couponCents ?? 0;
    const itemized = lines.length > 0 && lines.every(x => safe(x.amountCents)) &&
      safe(lineSum) && safe(coupon) && coupon >= 0 && lineSum - coupon === total;
    if (itemized) {
      for (const line of lines) {
        const id = productById.get(line.productId)?.categoryId;
        const knownCategory = id != null && categoryById.has(id);
        add(categories, knownCategory ? id : 'unclassified', knownCategory ? categoryById.get(id) : '', line.amountCents);
        detail(purchase, shopName, { isLine: true, lineId: line.id ?? null, name: line.description || productById.get(line.productId)?.name || '',
          categoryId: knownCategory ? id : null, productId: productById.has(line.productId) ? line.productId : null,
          amountCents: line.amountCents, packageCount: line.packageCount, packSize: line.packSize, packUnit: line.packUnit });
        if (safe(line.savingsCents) && line.savingsCents > 0) savingsCents += line.savingsCents;
      }
      if (coupon) {
        add(categories, 'coupon', '', -coupon);
        detail(purchase, shopName, { name: '', amountCents: -coupon, coupon: true });
      }
    } else {
      add(categories, 'unclassified', '', total);
      detail(purchase, shopName, { name: purchase.description || purchase.name || '', amountCents: total });
      if (lines.length > 0) incomplete++;
      if (!safe(purchase.totalCents) && Number.isFinite(purchase.saving) && purchase.saving > 0) {
        savingsCents += money(purchase.saving * 100) ?? 0;
      }
    }
    rows.push({ id: purchase.id, date: purchase.date, shop: shopName, description: purchase.description || purchase.name || lines.map(line => line.description).filter(Boolean).join('; '),
      totalCents: total, itemized });
  }
  if (![totalCents, savingsCents, ...[...categories.values(), ...shops.values(), ...groupTotals.values(), ...products.values()].map(x => x.amountCents)].every(safe)) return null;
  const order = map => [...map.values()].sort((a, b) => b.amountCents - a.amountCents);
  return { totalCents, savingsCents, incomplete, categories: order(categories), shops: order(shops), products: order(products),
    rows, detailRows, groups: order(groupTotals), foodTotalCents: groupTotals.get('food')?.amountCents ?? 0,
    unclassifiedCents: groupTotals.get('unclassified')?.amountCents ?? 0,
    unallocatedCouponCents: groupTotals.get('coupon')?.amountCents ?? 0 };
}

export function budgetProgress(totalCents, budgetCents) {
  if (!safe(totalCents) || !safe(budgetCents) || budgetCents < 0 || !safe(budgetCents - totalCents)) return null;
  const over = totalCents > budgetCents;
  return { remainingCents: budgetCents - totalCents, over,
    fraction: budgetCents === 0 ? (over ? 1 : 0) : Math.max(0, totalCents / budgetCents) };
}

// Extrapolate confirmed current-month spend only after at least a week of
// elapsed calendar days and at least two recorded purchase days.
export function spendingProjection(report, month, now, field = 'totalCents') {
  if (!report || report.incomplete || !validDate(now) || month !== now.slice(0, 7)) return null;
  const lastDay = Number(budgetMonthRange(month).to.slice(-2));
  const elapsed = Number(now.slice(-2));
  if (elapsed < 7 || new Set(report.rows.filter(row => row.date <= now).map(row => row.date)).size < 2 ||
      report.rows.some(row => row.date > now) || !safe(report[field]) || report[field] < 0) return null;
  return money(report[field] / elapsed * lastDay);
}

// Same-day observations weighted by purchased quantity, latest eligible date.
// Use actual paid price on the line (before unallocated header coupons).
// Historical computations cannot see future purchases or stale data.
export function recordedPriceIndex(purchases) {
  const index = new Map();
  for (const purchase of purchases) {
    if (!validDate(purchase.date)) continue;
    for (const line of purchase.lines ?? []) {
      if (!line.productId || !units.has(line.packUnit) || !safe(line.amountCents) || line.amountCents < 0 ||
          !safe(line.packageCount) || line.packageCount < 1 || !(line.packSize > 0)) continue;
      const qty = line.packageCount * line.packSize;
      if (!Number.isFinite(qty) || qty > Number.MAX_SAFE_INTEGER) continue;
      const key = JSON.stringify([line.productId, line.packUnit]);
      if (!index.has(key)) index.set(key, new Map());
      const byDay = index.get(key);
      const old = byDay.get(purchase.date) ?? { quantity: 0, cents: 0 };
      old.quantity += qty;
      old.cents += line.amountCents;
      byDay.set(purchase.date, old);
    }
  }
  return index;
}

export function estimatedLine(index, { productId, quantity, unit }, cutoff) {
  if (!productId || !(quantity > 0) || !Number.isFinite(quantity) || !units.has(unit) || !validDate(cutoff)) {
    return { status: 'missing', amountCents: null };
  }
  const prices = index.get(JSON.stringify([productId, unit]));
  if (!prices) return { status: 'missing', amountCents: null };
  const date = [...prices.keys()].filter(x => x <= cutoff).sort().at(-1);
  if (!date) return { status: 'missing', amountCents: null };
  if (age(date, cutoff) > PRICE_MAX_AGE) return { status: 'stale', amountCents: null, date };
  const { cents, quantity: observationQuantity } = prices.get(date);
  const amountCents = safe(cents) ? money(cents / observationQuantity * quantity) : null;
  return amountCents === null ? { status: 'missing', amountCents: null } : { status: 'priced', amountCents, date };
}

function summarizeEstimates(lines) {
  const amount = lines.reduce((sum, line) => sum + (line.amountCents ?? 0), 0);
  const priced = lines.filter(x => x.status === 'priced').length;
  return {
    amountCents: priced && safe(amount) ? amount : null, priced, count: lines.length,
    stale: lines.filter(x => x.status === 'stale').length,
    partial: lines.filter(x => x.partial).length,
    complete: lines.length > 0 && priced === lines.length && safe(amount) && !lines.some(x => x.partial),
    lines
  };
}

function physicalQuantity(qty, unit) {
  const canonical = unit === 'pieces' ? 'Stk' : unit;
  const { packSize = null, packUnit = null } = normalizePackageMetadata({ packSize: parseQuantity(qty), packUnit: canonical });
  return { quantity: packSize, unit: packUnit === 'Stk' ? 'pieces' : packUnit };
}

export function recipeEstimate(meal, data, index, cutoff, servings = meal.recipeServings, usualPrices, averageItemWeights, useRecipePackageMeasures=false) {
  const validServings = safe(servings) && servings > 0 && safe(meal.recipeServings) && meal.recipeServings > 0;
  const ingredients = Array.isArray(meal.recipeIngredients) ? meal.recipeIngredients : [];
  const included = ingredients.map((ingredient, ingredientIndex) => ({ingredient, ingredientIndex}))
    .filter(({ingredient}) => !excludesRecipeCost(ingredient));
  const lines = included.map(({ingredient, ingredientIndex}) => {
    let { quantity, unit } = physicalQuantity(ingredient.qty, ingredient.unit);
    const packageMeasure=useRecipePackageMeasures ? explicitRecipePackageMeasure(ingredient) : null;
    if(packageMeasure){quantity=packageMeasure.quantity;unit=packageMeasure.unit;}
    const productId = ingredient.productId ?? data.stock?.find(row => row.id === ingredient.stockId)?.productId;
    const missing = reason => ({ status: 'missing', amountCents: null, reason, name: ingredient.name, ingredientIndex });
    if (!validServings) return missing('servings');
    if (!productId) return missing('product');
    // A user-entered average mass is only recipe-price evidence. Blank or
    // explicit piece units cannot be treated as grams without that evidence;
    // never infer volume-to-mass or apply this to stock/historical estimates.
    const usual = usualPrices?.get(productId);
    // Only the confirmed current recipe estimate can resolve an omitted
    // piece unit from an already-linked, measured count-based product.
    const count=useRecipePackageMeasures && !packageMeasure ?
      recipePieceQuantity(ingredient,data.products?.find(product=>product.id===productId)) : null;
    if(count!==null){quantity=count;unit='pieces';}
    const weight = averageItemWeights?.get(productId);
    const pieceUnit = isRecipeAverageCountUnit(ingredient.unit);
    const pieces = parseQuantity(ingredient.qty);
    const canUseWeight = count===null && !packageMeasure && pieceUnit && pieces > 0 && Number.isFinite(weight) &&
      weight > 0 && weight <= Number.MAX_SAFE_INTEGER && (!usual || usual.packUnit === 'g');
    const directPiecePurchase = canUseWeight && !usual && unit === 'pieces' && quantity > 0 &&
      estimatedLine(index, { productId, unit, quantity: quantity * servings / meal.recipeServings }, cutoff);
    const useWeight = canUseWeight && directPiecePurchase?.status !== 'priced';
    if (useWeight) {
      quantity = pieces * weight;
      unit = 'g';
    }
    const spoon=useRecipePackageMeasures && !packageMeasure
      ? recipeSpoonMeasure(ingredient,data.products?.find(product=>product.id===productId)) : null;
    if(spoon){quantity=spoon.quantity;unit='g';}
    const preparedGrams = useRecipePackageMeasures && !packageMeasure && unit === 'ml'
      ? gramsForPreparedVolume(data.products?.find(product => product.id === productId), quantity) : null;
    if (preparedGrams !== null) { quantity = preparedGrams; unit = 'g'; }
    if (!(quantity > 0) || !units.has(unit)) return missing('quantity');
    const scaled = quantity * servings / meal.recipeServings;
    if (!(scaled > 0) || !Number.isFinite(scaled) || scaled > Number.MAX_SAFE_INTEGER) return missing('quantity');
    if (usual) {
      if (!(usual.packSize > 0) || !Number.isFinite(usual.packSize) || !units.has(usual.packUnit)) return missing('package');
      if (usual.packUnit !== unit) return missing('unit');
      const amountCents = money(usual.amountCents / usual.packSize * scaled);
      if (amountCents === null || amountCents < 0) return missing('price');
      return { status: 'priced', amountCents, source: 'usual', name: ingredient.name, ingredientIndex, ...(useWeight ? { averageItemGrams: weight } : {}), ...(preparedGrams !== null ? { preparedGrams } : {}), ...(spoon ? { recipeSpoonMeasure:spoon } : {}), ...(packageMeasure ? { recipePackageMeasure: packageMeasure } : {}) };
    }
    const convertedResult = estimatedLine(index, { productId, unit, quantity: scaled }, cutoff);
    const result = useWeight && convertedResult.status === 'missing' && directPiecePurchase?.status === 'stale'
      ? directPiecePurchase : convertedResult;
    const knownProduct = useRecipePackageMeasures ? data.products?.find(product=>product.id===productId) : null;
    const incompatible = knownProduct?.packUnit && units.has(knownProduct.packUnit) && knownProduct.packUnit!==unit;
    return { ...result, ...(result.status === 'priced' ? { source: 'purchase', ...(useWeight ? { averageItemGrams: weight } : {}), ...(preparedGrams !== null ? { preparedGrams } : {}), ...(spoon ? { recipeSpoonMeasure:spoon } : {}), ...(packageMeasure ? { recipePackageMeasure: packageMeasure } : {}) } :
      { reason: result.status === 'stale' ? 'stale' : incompatible ? 'unit' : 'price' }), name: ingredient.name, ingredientIndex };
  });
  const result = summarizeEstimates(lines);
  return { ...result,
    ...(lines.some(line=>line.recipePackageMeasure) ? {usesRecipePackageMeasure:true,
      usesApproximateRecipePackageMeasure:lines.some(line=>line.recipePackageMeasure?.approximate)} : {}),
    ...(lines.some(line => line.preparedGrams !== undefined) ? { usesPreparedYield: true } : {}),
    ...(lines.some(line => line.recipeSpoonMeasure) ? { usesSpoonWeight: true } : {}),
    ...(lines.some(line => line.averageItemGrams) ? { usesAverageItemWeight: true } : {}), ignoredCount: ingredients.length - included.length, servings: validServings ? servings : null,
    perServingCents: result.complete ? money(result.amountCents / servings) : null };
}

// Current stock, not historical cash spending: opened quantities without
// a remaining measure are a lower-bound estimate of the closed packs only.
export function inventoryEstimate(data, index, cutoff) {
  const products = new Map(data.products.map(x => [x.id, x]));
  const stockLines = data.stock.filter(x => x.closed > 0 || x.opened > 0).map(stock => {
    const product = products.get(stock.productId);
    const available = getAvailableQuantity({ ...stock, packSize: product?.packSize, packUnit: product?.packUnit === 'pieces' ? 'Stk' : product?.packUnit });
    if (available.quantity === 0 && available.status === 'known') return { status: 'priced', amountCents: 0, name: product?.name, partial: available.estimated };
    const result = estimatedLine(index, { productId: stock.productId, quantity: available.quantity,
      unit: available.unit === 'Stk' ? 'pieces' : available.unit }, cutoff);
    return { ...result, name: product?.name ?? '', partial: available.status === 'partial' || available.estimated };
  });
  // Recipe cost is an estimate, never a historical lot-cost snapshot. Old
  // ingredient-only freezer records cannot be priced without a product link.
  const cookedLines = data.freezerMeals.filter(meal => meal.portions > 0).map(meal => {
    if (isFreezerIngredient(meal)) return { name: meal.name, status: 'missing', amountCents: null };
    const result = recipeEstimate(meal, data, index, cutoff, meal.portions);
    return { name: meal.name, status: result.complete ? 'priced' : result.stale ? 'stale' : 'missing',
      amountCents: result.complete ? result.amountCents : null, partial: result.ignoredCount > 0 };
  });
  return summarizeEstimates([...stockLines, ...cookedLines]);
}

export function basketEstimate(basket, index, cutoff) {
  return summarizeEstimates(basket.map(item => ({ ...estimatedLine(index, item, cutoff), name: item.name })));
}

export function wasteEstimate(waste, index, from, to) {
  return summarizeEstimates(waste.filter(item => item.date >= from && item.date <= to)
    .map(item => ({ ...estimatedLine(index, item, item.date), name: item.name, date: item.date })));
}

export function hypotheticalAvoidedCost(recipe, mealCents) {
  if (!recipe.complete || recipe.ignoredCount > 0 || !safe(mealCents) || mealCents < 0 || !safe(recipe.servings)) return null;
  return money(mealCents * recipe.servings - recipe.amountCents);
}

export function basketComparison(current, previous) {
  return current.complete && previous.complete ? money(current.amountCents - previous.amountCents) : null;
}

// Excel / LibreOffice recognize leading whitespace and control characters
// before formula operators. Treat untrusted text as literal cells.
export function csvCell(value, locale = 'de') {
  let text = typeof value === 'number' && Number.isFinite(value)
    ? new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 2 }).format(value) : String(value ?? '');
  if (typeof value !== 'number' && /^[\s\uFEFF]*[=+@\-\t\r\n]/u.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function budgetCsv(rows, locale = 'de') {
  return '\uFEFF' + rows.map(row => row.map(value => csvCell(value, locale)).join(';')).join('\r\n') + '\r\n';
}
