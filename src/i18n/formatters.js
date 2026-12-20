const fallbackLocale = 'de-DE';
const calendarDay = /^\d{4}-\d{2}-\d{2}$/u;

function resolveFormatLocale(locale) {
  if (typeof locale !== 'string') return fallbackLocale;
  try {
    const [supported] = Intl.DateTimeFormat.supportedLocalesOf(locale, { localeMatcher: 'lookup' });
    return supported && Intl.NumberFormat.supportedLocalesOf(supported, { localeMatcher: 'lookup' }).length
      ? supported
      : fallbackLocale;
  } catch (error) {
    if (error instanceof RangeError) return fallbackLocale;
    throw error;
  }
}

function parseCalendarDay(value) {
  if (typeof value !== 'string' || value.length !== 10 || !calendarDay.test(value) ||
      value.startsWith('0000-')) return null;
  const date = new Date(value + 'T00:00:00Z');
  // Date can normalize an impossible day into the following month.
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

// Presentation only: never parse user input or modify canonical dates and amounts.
export function createLocaleFormatters(locale) {
  const resolved = resolveFormatLocale(locale);
  const day = new Intl.DateTimeFormat(resolved, {
    day: 'numeric', month: 'numeric', year: 'numeric', calendar: 'gregory', timeZone: 'UTC'
  });
  const decimal = new Intl.NumberFormat(resolved);
  const currency = new Intl.NumberFormat(resolved, { style: 'currency', currency: 'EUR' });

  function formatDate(value) {
    const date = parseCalendarDay(value);
    return date ? day.format(date) : '';
  }

  function formatNumber(value, options) {
    if (!Number.isFinite(value)) return '';
    if (options === undefined) return decimal.format(value);
    const { minimumFractionDigits, maximumFractionDigits, maximumSignificantDigits, useGrouping } = options;
    return new Intl.NumberFormat(resolved, {
      minimumFractionDigits, maximumFractionDigits, maximumSignificantDigits, useGrouping
    }).format(value);
  }

  function formatEur(value) {
    return Number.isFinite(value) ? currency.format(value) : '';
  }

  return Object.freeze({ locale: resolved, formatDate, formatNumber, formatEur });
}
