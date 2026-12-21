const quantityOptions = { useGrouping: false, maximumSignificantDigits: 17 };

export function shoppingNumber(formats, value) {
  return Number.isFinite(value) ? formats.formatNumber(value, quantityOptions) : String(value ?? '');
}
