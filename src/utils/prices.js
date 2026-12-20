const euro = n => Number(n || 0).toLocaleString('de-DE', {
  style: 'currency',
  currency: 'EUR'
});

const parsePrice = s => Number(String(s || '').replace(',', '.')) || 0;

const BASE_UNITS = {
  g: { factor: 1000, label: 'kg' },
  ml: { factor: 1000, label: 'l' },
  Stk: { factor: 1, label: 'Stk' }
};
const formatGermanUnitPrice = (amount, unit) => euro(amount) + ' / ' + unit;

const fmtUnitPrice = (price, size, unit, formatRate = formatGermanUnitPrice) => {
  const b = BASE_UNITS[unit] || { factor: 1, label: unit };
  const s = Number(size) || 1;
  return formatRate((price / s) * b.factor, b.label);
};

export { euro, parsePrice, fmtUnitPrice };
