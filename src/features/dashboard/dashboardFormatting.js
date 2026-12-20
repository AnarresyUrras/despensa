const numberOptions = { useGrouping: false, maximumSignificantDigits: 17 };

export function dashboardAmount(formats, value) {
  return Number.isFinite(value)
    ? formats.formatNumber(value, numberOptions)
    : String(value ?? '');
}
