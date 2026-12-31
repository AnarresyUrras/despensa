import { isGenericRetailerName, normalizeRetailerName, resolveRetailer } from './retailerAliases.js';
import { countDueOccurrences, stockConsumptionForecast } from './inventory/consumptionRules.js';
import { getAvailableQuantity } from './stockPackageRules.js';
import { isManualShoppingCheckable } from './normalizedManualShoppingCheck.js';

export const MAX_STORES = 3;
export const MAX_SEARCH_STORES = 18;
export const FRESH_DAYS = 30;
const DAY_MS = 86400000;
const positive = value => Number.isFinite(value) && value > 0 && value <= Number.MAX_SAFE_INTEGER;
const cents = value => Number.isSafeInteger(value) && value >= 0;
const sortText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const nameKey = name => typeof name === 'string' ? name.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase() : '';
const units = new Map([['g', ['g', 1]], ['kg', ['g', 1000]], ['ml', ['ml', 1]], ['l', ['ml', 1000]],
  ['stk', ['pieces', 1]], ['stk.', ['pieces', 1]], ['stück', ['pieces', 1]], ['pieces', ['pieces', 1]],
  ['piece', ['pieces', 1]], ['unidad', ['pieces', 1]], ['unidades', ['pieces', 1]]]);
const packageUnits = new Set(['packages','cans','jars','bags','cartons','packungen','dosen','gläser','beutel',
  'kartons','paquetes','latas','tarros','bolsas','cajas']);

function day(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return null;
  const parsed = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value ? parsed : null;
}

// Canonical numeric fields can contain decimal amounts. Do arithmetic on
// their shortest decimal representations before converting back to a safe
// number, so 3 × 0.07 g does not become an extra fourth package.
function decimal(value) {
  const [mantissa, exponent = '0'] = String(value).toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  let coefficient = BigInt(whole + fraction);
  let scale = fraction.length - Number(exponent);
  if (scale < 0) { coefficient *= 10n ** BigInt(-scale); scale = 0; }
  return { coefficient, scale };
}

function decimalNumber(coefficient, scale) {
  return Number(String(coefficient) + 'e-' + scale);
}

function decimalProduct(a, b) {
  const left = decimal(a), right = decimal(b);
  return decimalNumber(left.coefficient * right.coefficient, left.scale + right.scale);
}

function wholePackages(required, size) {
  const a = decimal(required), b = decimal(size);
  const numerator = a.coefficient * 10n ** BigInt(b.scale);
  const denominator = b.coefficient * 10n ** BigInt(a.scale);
  return Number((numerator + denominator - 1n) / denominator);
}

function decimalExcess(amount, required) {
  const a = decimal(amount), b = decimal(required);
  const scale = Math.max(a.scale,b.scale);
  return Math.max(0, decimalNumber(a.coefficient * 10n ** BigInt(scale-a.scale) -
    b.coefficient * 10n ** BigInt(scale-b.scale), scale));
}

export function physicalAmount(qty, unit) {
  const conversion = units.get(nameKey(unit));
  if (!positive(qty) || !conversion) return null;
  const amount = decimalProduct(qty, conversion[1]);
  return positive(amount) && (conversion[0] !== 'pieces' || Number.isSafeInteger(amount))
    ? { qty: amount, unit: conversion[0] } : null;
}

function retailerInfo(retailers, name) {
  if (typeof name !== 'string' || isGenericRetailerName(name)) return null;
  const retailer = resolveRetailer(retailers, name);
  return retailer ? { key: retailer.id, label: retailer.name } : { key: normalizeRetailerName(name), label: name.trim() };
}

// At most the latest observation of each product/retailer/actual package
// size contributes. A same-day price conflict is resolved conservatively.
export function collectShoppingObservations(data, pricing, voided, today, promotions = []) {
  const now = day(today);
  const latest = new Map();
  function append(raw) {
    const retailer = retailerInfo(data.retailers ?? [], raw.shop);
    const observed = day(raw.date);
    const measure = physicalAmount(raw.size, raw.unit);
    if (!retailer || observed === null || now === null || observed > now || !measure ||
        !cents(raw.amountCents) || raw.amountCents === 0 || !Number.isSafeInteger(raw.packageCount) || raw.packageCount <= 0 ||
        !raw.productId || !raw.referenceId) return;
    const ageDays = (now - observed) / DAY_MS;
    const entry = { ...raw, size: measure.qty, unit: measure.unit, retailer, ageDays, fresh: raw.source === 'promotion' || ageDays <= FRESH_DAYS,
      unitCents: raw.amountCents / raw.packageCount / measure.qty * (measure.unit === 'pieces' ? 1 : 1000) };
    const key = JSON.stringify([raw.productId, retailer.key, measure.unit, measure.qty, raw.source === 'promotion']);
    const old = latest.get(key);
    const currentPrice = old ? BigInt(entry.amountCents) * BigInt(old.packageCount) : 0n;
    const pastPrice = old ? BigInt(old.amountCents) * BigInt(entry.packageCount) : 0n;
    if (!old || entry.date > old.date || (entry.date === old.date &&
      (currentPrice > pastPrice || (currentPrice === pastPrice &&
          sortText(entry.referenceId, old.referenceId) < 0)))) latest.set(key, entry);
  }
  for (const [productId, offer] of pricing ?? []) {
    for (const entry of offer.observations ?? []) {
      append({ productId, referenceId: entry.id, source: 'catalog', date: entry.date, shop: entry.shop,
        amountCents: entry.amountCents, size: entry.size, unit: entry.unit, packageCount: 1 });
    }
  }
  // Void status must be known, otherwise no purchase-derived estimate.
  if (voided instanceof Set) {
    for (const purchase of data.purchases ?? []) {
      if (voided.has(purchase.id)) continue;
      for (const line of purchase.lines ?? []) {
        append({ productId: line.productId, referenceId: line.id, purchaseId: purchase.id, source: 'purchase',
          date: purchase.date, shop: purchase.store, amountCents: line.amountCents, size: line.packSize,
          unit: line.packUnit, packageCount: line.packageCount });
      }
    }
  }
  // Explicitly valid deals are distinct from dated price observations.
  // Read-only forecasts may supply them; the persisted recommendation contract
  // intentionally still accepts historical catalog/purchase sources only.
  for (const offer of Array.isArray(promotions) ? promotions : []) {
    const from = day(offer?.validFrom), until = day(offer?.validUntil);
    if (offer?.active !== true || from === null || until === null || now === null ||
        from > now || until < now || !data.products?.some(product => product.id === offer.productId)) continue;
    append({ productId: offer.productId, referenceId: offer.id, source: 'promotion',
      date: offer.date, shop: offer.shop, amountCents: offer.amountCents,
      size: offer.size, unit: offer.unit, packageCount: 1, validUntil: offer.validUntil });
  }
  // A verified, currently dated promotion is stronger evidence than an
  // older price for the exact same product, retailer and package size.
  const comparable = row => JSON.stringify([row.productId, row.retailer.key, row.unit, row.size]);
  const active = new Set([...latest.values()].filter(row => row.source === 'promotion').map(comparable));
  return [...latest.values()].filter(row => row.source === 'promotion' || !active.has(comparable(row)))
    .sort((a, b) => sortText(a.productId, b.productId) ||
    sortText(a.retailer.key, b.retailer.key) || a.size - b.size || sortText(a.referenceId, b.referenceId));
}

export function shoppingRequirementsForOptimizer(data, items) {
  const products = data.products ?? [];
  const requirements = items.filter(item => !item.done && !item.checked).map(item => {
    const stock = (data.stock ?? []).find(row => row.id === item.stockId);
    const id = item.productId ?? stock?.productId;
    const matches = products.filter(product => id ? product.id === id : nameKey(product.name) === nameKey(item.name));
    const product = matches.length === 1 ? matches[0] : null;
    const base = { item, product, expected: (data.shopping ?? []).find(row => row.id === item.id) ?? null };
    if (!product) return { ...base, reason: matches.length > 1 ? 'ambiguous' : 'unknownProduct' };
    const canonical = physicalAmount(product.packSize, product.packUnit);
    const measured = physicalAmount(item.qty, item.unit);
    // Stock-linked rows use stock units (even pieces may be packages of pieces).
    // Only explicit physical, unlinked recipe rows consume measured units.
    const packCount = Boolean(item.stockId) || !item.unit || packageUnits.has(nameKey(item.unit));
    if (packCount && canonical && positive(Number(item.qty))) {
      const quantity = physicalAmount(decimalProduct(Number(item.qty), canonical.qty), canonical.unit);
      if (quantity) return { ...base, required: quantity.qty, unit: quantity.unit, assumedPackages: true };
    }
    if (!packCount && measured && canonical && measured.unit === canonical.unit) {
      return { ...base, required: measured.qty, unit: measured.unit, assumedPackages: false };
    }
    return { ...base, reason: 'unknownQuantity' };
  });
  const counts = new Map();
  for (const requirement of requirements) {
    if (requirement.product) counts.set(requirement.product.id, (counts.get(requirement.product.id) ?? 0) + 1);
  }
  // Overlaps may represent the same need (e.g. minimum stock plus a manual
  // entry), not necessarily additive demand. Do not silently double count.
  return requirements.map(requirement => counts.get(requirement.product?.id) > 1 ?
    { ...requirement, reason: 'overlap' } : requirement);
}

function quantityAvailable(product, stock) {
  return getAvailableQuantity({ ...stock, packSize: product.packSize,
    packUnit: product.packUnit === 'pieces' ? 'Stk' : product.packUnit });
}

export function stockConstraints(data, requirement, forecastRules, today, { space = '', expiry = '' } = {}) {
  const product = requirement.product;
  const positions = (data.stock ?? []).filter(stock => stock.productId === product?.id);
  const measures = positions.map(stock => quantityAvailable(product, stock));
  const unknownStock = measures.some(entry => entry.status !== 'known' || entry.estimated);
  const current = unknownStock ? null : measures.reduce((sum, entry) => sum + entry.quantity, 0);
  const expiryDay = day(expiry), now = day(today);
  const capacity = space !== '' && space != null && Number.isFinite(Number(space)) && Number(space) >= 0 ? Number(space) : null;
  let forecast = null;
  if (forecastRules instanceof Map && now !== null && expiryDay !== null && expiryDay >= now && positions.length &&
      !unknownStock && positions.every(stock => !stock.expiry || stock.expiry >= today)) {
    const quantities = positions.map(stock => {
      const rule = forecastRules.get(stock.id);
      if (!rule) return null;
      try {
        const status = stockConsumptionForecast(rule, { ...stock, stockUnit: product.stockUnit }, today);
        return status.status === 'ready'
          ? (countDueOccurrences(rule, expiry) - countDueOccurrences(rule, today)) * rule.quantity * product.packSize : null;
      } catch {
        return null;
      }
    });
    if (quantities.every(value => Number.isFinite(value) && value >= 0)) forecast = Math.max(0,
      quantities.reduce((sum, value) => sum + value, 0) - current);
  }
  return { capacity, forecast, expiryKnown: expiryDay !== null && now !== null && expiryDay >= now,
    invalidExpiry: Boolean(expiry && (expiryDay === null || now === null || expiryDay < now)),
    invalidCapacity: Boolean(space !== '' && capacity === null), current };
}

function evaluateOption(requirement, observation, constraints, offer) {
  if (requirement.reason || requirement.unit !== observation.unit || requirement.product.id !== observation.productId) return null;
  const packages = wholePackages(requirement.required, observation.size);
  if (!Number.isSafeInteger(packages) || packages <= 0) return null;
  const amount = decimalProduct(packages, observation.size);
  if (!positive(amount) || amount < requirement.required) return null;
  // Preserve actual purchasable package rounding; prior multi-pack receipt
  // prices are estimates, rounded up to whole cents for the basket.
  const denominator = BigInt(observation.packageCount);
  const total = Number((BigInt(observation.amountCents) * BigInt(packages) + denominator - 1n) / denominator);
  if (!cents(total)) return null;
  const excess = decimalExcess(amount, requirement.required);
  const bulk = constraints.invalidExpiry || constraints.invalidCapacity ||
    (constraints.capacity !== null && amount > constraints.capacity) ||
    (excess > 0 && constraints.forecast !== null && excess > constraints.forecast) ? 'blocked' :
    excess > 0 && (constraints.capacity === null || !constraints.expiryKnown || constraints.forecast === null)
      ? 'uncertain' : 'rounded';
  const usual = offer?.usualCents;
  const target = offer?.targetCents;
  const size = requirement.product.packSize;
  const regularEstimate = cents(usual) && usual > 0 && positive(size) ? Math.round(usual * amount / size) : null;
  const targetEstimate = cents(target) && target > 0 && positive(size) ? Math.round(target * amount / size) : null;
  return { ...requirement, observation, packages, amount, total, excess, bulk,
    estimatedSavings: cents(regularEstimate) ? Math.max(0, regularEstimate - total) : null,
    targetMet: cents(targetEstimate) ? total <= targetEstimate : null };
}

function bestOption(options) {
  return [...options].sort((a, b) => a.total - b.total || a.excess - b.excess ||
    sortText(a.observation.retailer.key, b.observation.retailer.key) ||
    sortText(a.observation.referenceId, b.observation.referenceId))[0] ?? null;
}

function combinations(keys, max, visit, start = 0, selected = []) {
  if (selected.length) visit(selected);
  if (selected.length === max) return;
  for (let index = start; index < keys.length; index += 1) {
    combinations(keys, max, visit, index + 1, [...selected, keys[index]]);
  }
}

function compareBasket(a, b) {
  return a.missing.length - b.missing.length || a.total - b.total || a.stores.length - b.stores.length ||
    sortText(JSON.stringify(a.stores), JSON.stringify(b.stores));
}

export function optimizeShopping({ data, items, pricing, voided, today, maxStores = 2,
  extraTripCents = 0, allowedStores = null, limits = new Map(), forecastRules = null, promotions = [] }) {
  const observations = collectShoppingObservations(data, pricing, voided, today, promotions);
  const requirements = shoppingRequirementsForOptimizer(data, items);
  const storeMap = new Map(observations.filter(entry => requirements.some(r => r.product?.id === entry.productId))
    .map(entry => [entry.retailer.key, entry.retailer.label]));
  const stores = [...storeMap].sort(([a], [b]) => sortText(a, b)).map(([key, label]) => ({ key, label }));
  const selected = stores.filter(store => allowedStores === null || allowedStores.has(store.key)).map(store => store.key);
  const options = requirements.map(requirement => {
    const constraints = stockConstraints(data, requirement, forecastRules, today, limits.get(requirement.item.id));
    const available = observations.filter(entry => selected.includes(entry.retailer.key)).map(entry =>
      evaluateOption(requirement, entry, constraints, pricing?.get(requirement.product?.id))).filter(Boolean);
    return { ...requirement, constraints, available,
      reason: requirement.reason ?? (!available.length ? 'noObservation' :
        available.every(entry => !entry.observation.fresh) ? 'stale' :
          available.every(entry => entry.bulk === 'blocked' || !entry.observation.fresh) ? 'quantityConstraint' : null) };
  });
  const valid = Number.isSafeInteger(maxStores) && maxStores >= 1 && maxStores <= MAX_STORES &&
    cents(extraTripCents) && extraTripCents <= 10000000;
  const tooManyStores = selected.length > MAX_SEARCH_STORES;
  if (!valid || tooManyStores || !requirements.length) return { options, stores, valid, tooManyStores, single: null, multi: null };
  let single = null, multi = null;
  const singles = [];
  combinations(selected, maxStores, subset => {
    // At most eight masks (three stores). Unlike greedy assignment, the
    // all-stores mask also finds the best feasible multi-store alternative
    // when it is dominated by a single store.
    let states = new Map([[0, { lines: [], subtotal: 0, excess: 0 }]]);
    const missing = [];
    for (const requirement of options) {
      const byStore = subset.map(key => bestOption(requirement.available.filter(option => option.observation.fresh &&
        option.bulk !== 'blocked' && option.observation.retailer.key === key)));
      if (byStore.every(option => option === null)) {
        missing.push(requirement);
        continue;
      }
      const next = new Map();
      for (const [mask, state] of states) byStore.forEach((line, index) => {
        if (!line) return;
        const key = mask | 1 << index;
        const subtotal = state.subtotal + line.total;
        if (!cents(subtotal)) return;
        const excess = state.excess + line.excess;
        const previous = next.get(key);
        if (!previous || subtotal < previous.subtotal || (subtotal === previous.subtotal && excess < previous.excess)) {
          next.set(key, { lines: [...state.lines, line], subtotal, excess });
        }
      });
      states = next;
    }
    const chosen = states.get((1 << subset.length) - 1);
    if (!chosen) return;
    const trips = Math.max(0, subset.length - 1) * extraTripCents;
    const total = chosen.subtotal + trips;
    if (!cents(total)) return;
    const basket = { lines: chosen.lines, missing, stores: subset, subtotal: chosen.subtotal, trips, total };
    if (subset.length === 1) {
      singles.push(basket);
      if (!single || compareBasket(basket, single) < 0) single = basket;
    }
    if (subset.length > 1 && (!multi || compareBasket(basket, multi) < 0)) multi = basket;
  });
  return { options, stores, valid, tooManyStores, single, multi, singles: singles.sort(compareBasket) };
}

// Application is an annotation of existing durable items, not a second
// requirement, a changed quantity, check, inventory update or transaction.
export function planShoppingRecommendation(line, previous = null) {
  if (line.item.auto || line.item.checked || line.item.done || !line.expected ||
      (!isManualShoppingCheckable(line.expected) && !line.expected.stockId && !line.expected.id.startsWith('physical-manual:'))) return null;
  const { observation, packages, amount, excess, total, product, expected, required, assumedPackages } = line;
  if (!observation.fresh || line.bulk === 'blocked' || observation.source === 'promotion') return null;
  return { id: expected.id, expected, expectedPlan: previous,
    plan: { shopping: expected, productId: product.id, productName: product.name, shop: observation.shop,
      referenceId: observation.referenceId, purchaseId: observation.purchaseId ?? null, observedOn: observation.date,
      source: observation.source, packageSize: observation.size, unit: observation.unit,
      packages, amount, excess, required, assumedPackages, estimatedCents: total } };
}

export function isShoppingRecommendationMutation(value) {
  if (!value || !Array.isArray(value.entries) || Object.keys(value).length !== 1 || !value.entries.length || value.entries.length > 100) return false;
  const ids = new Set();
  return value.entries.every(entry => {
    if (!entry || typeof entry !== 'object' || Object.keys(entry).length !== 4 ||
      !['id','expected','expectedPlan','plan'].every(key => Object.hasOwn(entry,key))) return false;
    const { id, expected, expectedPlan, plan } = entry;
    if (typeof id !== 'string' || !id || ids.has(id) || expected?.id !== id || expected.done !== false ||
        expected.auto === true || (expectedPlan !== null && expectedPlan?.shopping?.id !== id)) return false;
    ids.add(id);
    if (plan === null) return expectedPlan !== null;
    const planKeys = ['shopping','productId','productName','shop','referenceId','purchaseId','observedOn','source','packageSize','unit',
      'packages','amount','excess','required','assumedPackages','estimatedCents'];
    return Boolean(plan && Object.keys(plan).length === planKeys.length && planKeys.every(key => Object.hasOwn(plan,key)) &&
      sameJson(plan.shopping, expected) && typeof plan.productId === 'string' && typeof plan.productName === 'string' &&
      typeof plan.shop === 'string' && plan.shop.trim() && typeof plan.referenceId === 'string' &&
      ['catalog','purchase'].includes(plan.source) && (plan.source === 'catalog' ? plan.purchaseId === null :
        typeof plan.purchaseId === 'string' && plan.purchaseId !== '') && ['g','ml','pieces'].includes(plan.unit) &&
      day(plan.observedOn) !== null && positive(plan.packageSize) && positive(plan.required) &&
      Number.isSafeInteger(plan.packages) && plan.packages > 0 && positive(plan.amount) &&
      Number.isFinite(plan.excess) && plan.excess >= 0 && cents(plan.estimatedCents) && plan.estimatedCents > 0 &&
      typeof plan.assumedPackages === 'boolean' && plan.amount >= plan.required &&
      Math.abs(plan.amount - plan.packageSize * plan.packages) <= 0.000001 &&
      Math.abs(plan.amount - plan.required - plan.excess) <= 0.000001);
  });
}

function sameJson(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key => Object.hasOwn(right, key) && sameJson(left[key], right[key]));
}

export function visibleShoppingRecommendation(item, expected, plan) {
  return !item.done && !item.checked && !item.auto && plan && sameJson(expected, plan.shopping) ? plan : null;
}

// A previously accepted recommendation remains removable but its amount is
// no longer a quote when the cited purchase line has been corrected or voided.
export function shoppingRecommendationSourceCurrent(plan, data, voided) {
  if (plan?.source !== 'purchase') return true;
  if (data?.storageVersion !== 2 || !(voided instanceof Set) || voided.has(plan.purchaseId)) return false;
  const purchase = data.purchases?.find(row => row.id === plan.purchaseId);
  const line = purchase?.lines?.find(row => row.id === plan.referenceId);
  return Boolean(line && line.productId === plan.productId && purchase.date === plan.observedOn &&
    purchase.store === plan.shop && line.packSize === plan.packageSize && line.packUnit === plan.unit &&
    Number.isSafeInteger(line.amountCents) && line.amountCents > 0 &&
    Number.isSafeInteger(line.packageCount) && line.packageCount > 0 &&
    Math.ceil(line.amountCents * plan.packages / line.packageCount) === plan.estimatedCents);
}
