import { consumptionCalendarDate, stockConsumptionForecast, restockWarning } from '../../domain/inventory/consumptionRules.js';

import { promotionAlerts } from '../catalog/activePromotions.js';

export const notificationCategories = ['expiry', 'freezer', 'low', 'restock', 'offer'];
export const defaultNotificationPreferences = Object.freeze({
  expiryDays: 14, freezerDays: 180, offerDays: 30,
  expiry: true, freezer: true, low: true, restock: true, offer: true
});
const DAY_MS = 86400000;

function dateValue(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return null;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : null;
}

function relativeDays(value, today) {
  const end = dateValue(value), start = dateValue(today);
  return end === null || start === null ? null : (end - start) / DAY_MS;
}

export function notificationPreferences(value) {
  const defaults = defaultNotificationPreferences;
  const bounded = (key, min, max) => Number.isInteger(value?.[key]) && value[key] >= min && value[key] <= max ? value[key] : defaults[key];
  return {
    expiryDays: bounded('expiryDays', 0, 90), freezerDays: bounded('freezerDays', 1, 730),
    offerDays: bounded('offerDays', 1, 365),
    ...Object.fromEntries(notificationCategories.map(key => [key, typeof value?.[key] === 'boolean' ? value[key] : defaults[key]]))
  };
}

export function deriveNotifications({ stock = [], meals = [], offers = [], activePromotions, rules = new Map(), preferences, today = consumptionCalendarDate() }) {
  const p = notificationPreferences(preferences);
  const items = new Map();
  function add(category, entity, evidence, extra = {}) {
    if (!p[category] || !entity?.id || !entity?.name) return;
    const id = JSON.stringify([category, entity.id, evidence]);
    items.set(id, { id, category, entityId: entity.id, name: entity.name, ...extra });
  }
  for (const product of stock) {
    const total = product.closed + product.opened;
    if (!Number.isFinite(total) || total < 0) continue;
    const days = relativeDays(product.expiry, today);
    // Existing stock forms record MHD only; an explicitly typed use-by date can
    // be represented by a future source. Never infer safety from either date.
    if (total > 0 && days !== null && days <= p.expiryDays) {
      const dateType = product.expiryType === 'useBy' ? 'useBy' : product.expiryType === undefined || product.expiryType === 'bestBefore' ? 'bestBefore' : 'unknownDate';
      add('expiry', product, [product.expiry, dateType], { date: product.expiry, days, dateType, destination: 'stock', location: product.displayLocation ?? product.location });
    }
    const rule = rules.get(product.id);
    let warning = null;
    if (rule && p.restock) {
      try {
        const forecast = stockConsumptionForecast(rule, product, today);
        warning = restockWarning(rule, forecast);
        if (warning) add('restock', product, [rule.revision, warning, total], {
          product, rule, warning, destination: 'stock', location: product.displayLocation ?? product.location, date: forecast.restockDate, total
        });
      } catch {
        // Invalid/incomplete forecasts must not produce an actionable alert.
      }
    }
    if (!warning && product.min > 0 && total < product.min)
      add('low', product, [product.min, total], { total, minimum: product.min, destination: 'stock', location: product.displayLocation ?? product.location });
  }
  for (const meal of meals) {
    const days = relativeDays(meal.date, today);
    if (meal.portions > 0 && days !== null && -days >= p.freezerDays)
      add('freezer', meal, meal.date, { days: -days, date: meal.date, destination: 'freezer', location: meal.location });
  }
  if (Array.isArray(activePromotions)) {
    for (const row of promotionAlerts(activePromotions, today, p.offerDays)) {
      add('offer', row.product, [row.id, row.amountCents, row.size, row.validFrom, row.validUntil, row.product.targetPrice], {
        shop:row.shop, date:row.date, price:row.amountCents/100, size:row.size,
        unit:row.unit === 'pieces' ? 'Stk' : row.unit, destination:'offers', promotionId:row.id,
        validUntil:row.validUntil, promotion:true
      });
    }
  } else for (const product of offers) {
    if (!(product.targetPrice > 0) || product.packSizeKnown === false) continue;
    // Observe the latest recorded compatible price in each shop. Never treat a
    // historical purchase as a live supermarket offer.
    const latest = new Map();
    for (const observation of product.priceHistory ?? []) {
      const shop = observation.shop?.trim();
      const days = relativeDays(observation.date, today);
      if (!shop || days === null || days > 0 || !Number.isFinite(observation.price) ||
          observation.price <= 0 || (product.normalizedProduct && observation.unit !== product.normalizedProduct.packUnit)) continue;
      const key = shop.toLowerCase();
      const previous = latest.get(key);
      if (!previous || previous.date <= observation.date) latest.set(key, observation);
    }
    for (const observation of latest.values()) {
      if (relativeDays(observation.date, today) < -p.offerDays || !Number.isFinite(observation.size) || observation.size <= 0 ||
          observation.price / observation.size > product.targetPrice / (product.packSize || 1)) continue;
      add('offer', product, [observation.shop.toLowerCase(), observation.id ?? observation.date, observation.price, observation.size, product.targetPrice], {
        shop: observation.shop, date: observation.date, price: observation.price, size: observation.size, unit: product.unit, destination: 'offers'
      });
    }
  }
  return [...items.values()].sort((a, b) => notificationCategories.indexOf(a.category) - notificationCategories.indexOf(b.category) ||
    (a.category === 'expiry' ? a.days - b.days : 0) || a.id.localeCompare(b.id));
}

export function notificationStatus(item, states, now = Date.now()) {
  const state = states.get(item.id);
  if (!state || !['unread', 'read', 'dismissed', 'snoozed'].includes(state.status) || !Number.isFinite(Date.parse(state.changedAt))) return 'unread';
  // A low-stock/restock cause may recur with the same quantity; don't suppress
  // a later episode forever. Explicit dismissal on dated evidence is stable.
  if (['low', 'restock'].includes(item.category) && now >= Date.parse(state.changedAt) + 7 * DAY_MS) return 'unread';
  if (state.status === 'snoozed') return now < Date.parse(state.until) ? 'snoozed' : 'unread';
  return state.status;
}
