// Explicit, product-specific recipe-price evidence. Keep spoon sizes and
// level/heaped fills independent; these are not generic item weights.
export const SPOON_KEYS = Object.freeze(['el','elHeaped','tl','tlHeaped']);
const positive = value => Number.isFinite(value) && value > 0 && value <= Number.MAX_SAFE_INTEGER;
export const validRecipeSpoonGrams = value => value == null || (typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).every(key => SPOON_KEYS.includes(key) && positive(value[key])));

// Form strings are not accepted as persisted evidence. Empty values clear a
// single conversion; an empty map is normalized to null, not an inferred mass.
export function parseRecipeSpoonGramsDraft(value) {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !SPOON_KEYS.includes(key))) return undefined;
  const result = {};
  for (const key of SPOON_KEYS) {
    if (!Object.hasOwn(value,key)) continue;
    const text=String(value[key] ?? '').trim();
    if (!text) continue;
    const grams=/^\d+(?:[.,]\d+)?$/u.test(text) ? Number(text.replace(',', '.')) : NaN;
    if (!positive(grams)) return undefined;
    result[key]=grams;
  }
  return Object.keys(result).length ? result : null;
}
