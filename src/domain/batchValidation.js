export function requireId(value) {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim()) {
    throw new TypeError('Expected a non-empty string identifier');
  }
  return value;
}

export function requireCount(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError('Invalid quantity');
  }
  return value;
}

export function optionalDate(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) {
    throw new RangeError('Invalid calendar date');
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new RangeError('Invalid calendar date');
  }
  return value;
}
