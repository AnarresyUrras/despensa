const DAY_MS = 86400000;
const MAX_DATE = '9999-12-31';

function calendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01' || value > MAX_DATE) {
    throw new RangeError('Expected an ISO calendar date');
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new RangeError('Invalid calendar date');
  }
  return date;
}

function positiveInteger(value, name) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`Invalid ${name}`);
}

function nonnegativeInteger(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`Invalid ${name}`);
}

export function validateConsumptionRule(rule) {
  calendarDate(rule.startDate);
  positiveInteger(rule.quantity, 'quantity');
  positiveInteger(rule.interval, 'interval');
  nonnegativeInteger(rule.minimumStock, 'minimum stock');
  if (!['day', 'week', 'month'].includes(rule.intervalUnit)) throw new RangeError('Invalid interval unit');
  if (typeof rule.enabled !== 'boolean') throw new TypeError('Invalid enabled flag');
  return rule;
}

function occurrenceDate(rule, index) {
  const start = calendarDate(rule.startDate);
  const offset = rule.interval * index;
  if (rule.intervalUnit === 'month') {
    const day = start.getUTCDate();
    start.setUTCDate(1);
    start.setUTCMonth(start.getUTCMonth() + offset);
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    start.setUTCDate(Math.min(day, end.getUTCDate()));
  } else {
    start.setUTCDate(start.getUTCDate() + offset * (rule.intervalUnit === 'week' ? 7 : 1));
  }
  if (!Number.isFinite(start.getTime()) || start.getUTCFullYear() > 9999) return null;
  return start.toISOString().slice(0, 10);
}

export function countDueOccurrences(rule, asOfDate) {
  validateConsumptionRule(rule);
  const end = calendarDate(asOfDate);
  const start = calendarDate(rule.startDate);
  if (end < start) return 0;
  if (rule.intervalUnit !== 'month') {
    return Math.floor((end - start) / DAY_MS / (rule.intervalUnit === 'week' ? 7 : 1) / rule.interval);
  }
  const months = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth();
  const count = Math.floor(months / rule.interval);
  return count > 0 && occurrenceDate(rule, count) > asOfDate ? count - 1 : count;
}

// The caller must persist the cursor and inventory mutation in one transaction.
// A paused rule advances its cursor without deducting stock.
export function calculateConsumption(rule, { stock, processedOccurrences, asOfDate }) {
  nonnegativeInteger(stock, 'stock');
  nonnegativeInteger(processedOccurrences, 'processed occurrences');
  const due = countDueOccurrences(rule, asOfDate);
  const elapsed = Math.max(0, due - processedOccurrences);
  const consumed = rule.enabled ? Math.min(stock, elapsed * rule.quantity) : 0;
  return {
    consumed,
    remainingStock: stock - consumed,
    processedOccurrences: Math.max(processedOccurrences, due),
    needsRestock: stock - consumed <= rule.minimumStock,
  };
}

// Forecast assumes all due occurrences have already been processed.
export function forecastConsumption(rule, { stock, asOfDate }) {
  if (!Number.isFinite(stock) || stock < 0 || stock > Number.MAX_SAFE_INTEGER) throw new RangeError('Invalid stock');
  const due = countDueOccurrences(rule, asOfDate);
  const dateFor = quantity => quantity <= 0 ? asOfDate : rule.enabled
    ? occurrenceDate(rule, due + Math.ceil(quantity / rule.quantity)) : null;
  return {
    nextConsumptionDate: rule.enabled ? occurrenceDate(rule, due + 1) : null,
    restockDate: dateFor(stock - rule.minimumStock),
    depletionDate: dateFor(stock),
  };
}

// Match the calendar used by the server-side consumption processor, even when
// the browser is in a different timezone.
export function consumptionCalendarDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(now);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type).value.padStart(type === 'year' ? 4 : 2, '0')).join('-');
}

// Inventory quantities may be fractional, although each consumption event is
// an integer. The stock and rule are read independently. Never present precise
// dates while the rule's processing cursor is behind or ahead of the calendar.
export function stockConsumptionForecast(rule, product, asOfDate) {
  const stock = product.closed + product.opened;
  if (![product.closed, product.opened].every(value => Number.isFinite(value) && value >= 0) ||
      !Number.isFinite(stock) || stock > Number.MAX_SAFE_INTEGER) return { status: 'invalid' };
  if (rule.stockUnit !== (product.stockUnit ?? product.unit)) return { status: 'unitMismatch' };
  if (!rule.enabled) return { status: 'paused' };

  const due = countDueOccurrences(rule, asOfDate);
  const daysPerInterval = { day: 1, week: 7, month: 365.2425 / 12 };
  const dailyConsumption = rule.quantity / rule.interval / daysPerInterval[rule.intervalUnit];
  if (rule.processedOccurrences !== due) return { status: 'pending', stock, dailyConsumption };

  const { restockDate, depletionDate } = forecastConsumption(rule, { stock, asOfDate });
  const remainingDays = depletionDate === null ? null : (calendarDate(depletionDate) - calendarDate(asOfDate)) / DAY_MS;
  return { status: 'ready', stock, dailyConsumption, remainingDays, restockDate, depletionDate };
}

// Match the server-side restock episode predicate for a reconciled forecast.
// This is a presentation hint, not a notification delivery or a database write.
export function restockWarning(rule, forecast) {
  if (!rule.enabled || !rule.notificationsEnabled || forecast.status !== 'ready') return null;
  if (forecast.stock <= rule.minimumStock) return 'threshold';
  if (forecast.remainingDays !== null && forecast.remainingDays <= 7) return 'soon';
  return null;
}
