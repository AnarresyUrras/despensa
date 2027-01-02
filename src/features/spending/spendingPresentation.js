export function createSpendingPresentation(formats) {
  const monthLong = new Intl.DateTimeFormat(formats.locale, { month: 'long', calendar: 'gregory', timeZone: 'UTC' });
  const monthWithYear = new Intl.DateTimeFormat(formats.locale, { month: 'long', year: 'numeric', calendar: 'gregory', timeZone: 'UTC' });
  const monthShort = new Intl.DateTimeFormat(formats.locale, { month: 'short', calendar: 'gregory', timeZone: 'UTC' });
  const month = (formatter, value) => {
    const date = new Date(value + '-01T00:00:00Z');
    return Number.isFinite(date.getTime()) ? formatter.format(date) : '';
  };
  return {
    monthLong: value => month(monthLong, value),
    monthWithYear: value => month(monthWithYear, value),
    monthShort: value => month(monthShort, value),
    number: value => formats.formatNumber(Number(value), { useGrouping: false }),
    percent: (value, positive = false) => (positive ? '+' : '') + formats.formatNumber(value, { maximumFractionDigits: 1 })
  };
}
