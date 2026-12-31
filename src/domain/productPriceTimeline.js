import { isGenericRetailerName, normalizeRetailerName, resolveRetailer } from './retailerAliases.js';

const DAY_MS = 86400000;
const positive = value => Number.isFinite(value) && value > 0 && value <= Number.MAX_SAFE_INTEGER;
const cents = value => Number.isSafeInteger(value) && value >= 0;
const identifier = value => typeof value === 'string' && value.trim() !== '';
const units = new Map([['g', ['kg', 1000]], ['ml', ['l', 1000]], ['pieces', ['piece', 1]]]);

function calendarDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return null;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : null;
}

function retailerInfo(retailers, id, label) {
  const matchById = retailers.find(x => x.id === id);
  if (matchById) return { id: matchById.id, label: matchById.name };
  if (!identifier(label) || isGenericRetailerName(label)) return { id: null, label: '' };
  try {
    const match = resolveRetailer(retailers, label);
    if (match) return { id: match.id, label: match.name };
    return { id: 'label:' + normalizeRetailerName(label), label: label.trim() };
  } catch {
    return { id: null, label: label.trim() };
  }
}

// Input is the active household's confirmed v2 data (not an outbox projection).
// Date cutoffs, void verification and price sidecar readiness are caller-scoped.
export function productPriceTimeline({ data, pricing, voided, today }) {
  const now = calendarDay(today);
  if (data?.storageVersion !== 2 || !(pricing instanceof Map) || !(voided instanceof Set) || now === null) return null;
  const products = new Map((data.products ?? []).map(product => [product.id, product]));
  const retailers = data.retailers ?? [];
  const observations = [];
  const seen = new Set();
  const seenPurchases = new Set();
  function append({ key, productId, date, retailerId, store, amountCents, packSize, packUnit, packageCount, source, onOffer, unallocatedCoupon }) {
    const time = calendarDay(date);
    const conversion = units.get(packUnit);
    const quantity = packSize * packageCount;
    if (seen.has(key) || !products.has(productId) || time === null || time > now || !conversion || !cents(amountCents) ||
      !positive(packSize) || !Number.isSafeInteger(packageCount) || packageCount < 1 || !positive(quantity) ||
      (packUnit === 'pieces' && !Number.isSafeInteger(packSize))) return;
    const comparableQuantity = quantity / conversion[1];
    const unitCents = amountCents / comparableQuantity;
    if (!positive(comparableQuantity) || !cents(Math.round(unitCents))) return;
    seen.add(key);
    observations.push({
      key, productId, date, retailer: retailerInfo(retailers, retailerId, store), source,
      kind: source === 'catalog' ? 'observed' : onOffer === true ? 'promotion' : onOffer === false ? 'regular' : 'unknown',
      amountCents, packSize, packageCount, packUnit, unit: conversion[0], unitCents, comparableQuantity,
      ...(unallocatedCoupon ? { unallocatedCoupon: true } : {})
    });
  }
  for (const purchase of data.purchases ?? []) {
    if (!identifier(purchase.id) || seenPurchases.has(purchase.id) || purchase.currency !== 'EUR' || voided.has(purchase.id) || !cents(purchase.totalCents)) continue;
    const lines = purchase.lines ?? [];
    const coupon = purchase.couponCents ?? 0;
    const subtotal = lines.reduce((sum, line) => sum + line.amountCents, 0);
    if (!cents(coupon) || !cents(subtotal) || !lines.every(line => identifier(line.id) && (cents(line.amountCents) ||
        (purchase.invoice?.source === 'rewe-delivery' && line.invoiceAdjustment === 'deposit-return' && line.productId === null && Number.isSafeInteger(line.amountCents) && line.amountCents < 0))) ||
      new Set(lines.map(line => line.id)).size !== lines.length || subtotal - coupon !== purchase.totalCents) continue;
    seenPurchases.add(purchase.id);
    for (const line of lines) {
      // Unallocated header coupons affect the total only; use the actual line net price.
      append({ key: JSON.stringify(['purchase', purchase.id, line.id]), productId: line.productId,
        date: purchase.date, retailerId: purchase.retailerId, store: purchase.store, amountCents: line.amountCents,
        packSize: line.packSize, packUnit: line.packUnit, packageCount: line.packageCount,
        source: 'purchase', onOffer: line.onOffer, unallocatedCoupon: coupon > 0 });
    }
  }
  for (const [productId, offer] of pricing) {
    for (const item of offer.observations ?? []) {
      if (!identifier(item.id)) continue;
      append({ key: JSON.stringify(['catalog', productId, item.id]), productId, date: item.date,
        store: item.shop, amountCents: item.amountCents, packSize: item.size, packUnit: item.unit,
        packageCount: 1, source: 'catalog' });
    }
  }
  return observations.sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key));
}

export function priceTimelineWindow(observations, end, days) {
  const cutoff = calendarDay(end);
  if (!Array.isArray(observations) || cutoff === null || !Number.isSafeInteger(days) || days < 1 || days > 366) return [];
  return observations.filter(row => {
    const time = calendarDay(row.date);
    return time !== null && time <= cutoff && time > cutoff - days * DAY_MS;
  });
}

// Compare two equal, adjacent windows using explicitly regular paid prices,
// stable retailer and same physical unit. Weight by quantity, never mix shops.
export function comparablePriceTrends(observations, end, days) {
  const cutoff = calendarDay(end);
  if (!Array.isArray(observations) || cutoff === null || !Number.isSafeInteger(days) || days < 1 || days > 366) return null;
  const baselineEnd = new Date(cutoff - days * DAY_MS).toISOString().slice(0, 10);
  const windows = [priceTimelineWindow(observations, baselineEnd, days), priceTimelineWindow(observations, end, days)];
  const sampledProducts = new Set(windows.flatMap(rows => rows.map(row => row.productId))).size;
  const comparableProducts = new Set();
  const groups = new Map();
  windows.forEach((rows, period) => {
    for (const row of rows) {
      if (row.kind !== 'regular' || !row.retailer.id) continue;
      const key = JSON.stringify([row.productId, row.retailer.id, row.unit]);
      const group = groups.get(key) ?? { productId: row.productId, retailer: row.retailer, unit: row.unit,
        periods: [{ amount: 0, quantity: 0, count: 0 }, { amount: 0, quantity: 0, count: 0 }] };
      const part = group.periods[period];
      part.amount += row.amountCents;
      part.quantity += row.comparableQuantity;
      part.count++;
      groups.set(key, group);
    }
  });
  const comparable = [];
  for (const group of groups.values()) {
    const [before, after] = group.periods;
    if (![before, after].every(x => cents(x.amount) && positive(x.quantity) && x.count > 0) || before.amount === 0) continue;
    const beforeCents = before.amount / before.quantity;
    const afterCents = after.amount / after.quantity;
    const change = (afterCents - beforeCents) / beforeCents * 100;
    if (!Number.isFinite(change)) continue;
    comparable.push({ ...group, beforeCents, afterCents, change });
    comparableProducts.add(group.productId);
  }
  comparable.sort((a, b) => b.change - a.change || a.productId.localeCompare(b.productId));
  return { comparable, candidates: groups.size, sampledProducts, comparableProducts: comparableProducts.size, baselineEnd, end, days };
}
