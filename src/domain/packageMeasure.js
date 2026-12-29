// The persistent purchase/promotion contract uses grams, millilitres and
// pieces. User-facing kg/l values are converted at the input boundary only.
export function canonicalPackageMeasure(value, unit) {
  const text = String(value ?? '').trim().replace(',', '.');
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(text)) return null;
  const [whole = '', fractional = ''] = text.split('.');
  const large = unit === 'kg' || unit === 'l';
  // Shift the decimal point rather than multiply a binary float, e.g.
  // 1.001 kg must become exactly 1001 g, not 1000.9999999999999 g.
  const shifted = large ? `${whole || '0'}${fractional.slice(0, 3).padEnd(3, '0')}.${fractional.slice(3) || '0'}` : text;
  const size = Number(shifted);
  const canonicalUnit = unit === 'kg' ? 'g' : unit === 'l' ? 'ml' : unit;
  if (!['g', 'ml', 'pieces'].includes(canonicalUnit) || !Number.isFinite(size) || size <= 0 || size > Number.MAX_SAFE_INTEGER ||
      (canonicalUnit === 'pieces' && !Number.isSafeInteger(size))) return null;
  return { size, unit: canonicalUnit };
}

// OCR quantity arithmetic is checked against the explicitly printed rate
// unit, if present. Never treat mass, volume and pieces as interchangeable.
const countUnit = unit => !unit || unit === 'stk' ? 'pieces' : unit;
export function receiptQuantityMatches({ quantity, unit, unitPriceUnit, unitPriceCents, amountCents }) {
  if (!Number.isSafeInteger(unitPriceCents) || unitPriceCents < 0 || !Number.isSafeInteger(amountCents) || amountCents < 0) return false;
  const measure = canonicalPackageMeasure(quantity, countUnit(unit));
  const rate = canonicalPackageMeasure(1, countUnit(unitPriceUnit ?? unit));
  return Boolean(measure && rate && measure.unit === rate.unit &&
    Math.round(measure.size / rate.size * unitPriceCents) === amountCents);
}

export function comparablePackagePrice(amountCents, size, unit, packageCount = 1) {
  const measure = canonicalPackageMeasure(size, unit);
  if (!measure || !Number.isSafeInteger(amountCents) || amountCents < 0 || !Number.isSafeInteger(packageCount) || packageCount < 1) return null;
  const total = measure.size * packageCount;
  if (!Number.isFinite(total) || total > Number.MAX_SAFE_INTEGER) return null;
  const factor = measure.unit === 'pieces' ? 1 : 1000;
  const unitCents = amountCents / total * factor;
  if (!Number.isFinite(unitCents) || !Number.isSafeInteger(Math.round(unitCents))) return null;
  return { unitCents, unit: measure.unit === 'g' ? 'kg' : measure.unit === 'ml' ? 'l' : 'piece' };
}
