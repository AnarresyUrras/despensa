// Confirmed package-label evidence. A ratio survives a compatible gram-size
// correction, but must never convert liquid packages or unrelated units.
const positive = value => Number.isFinite(value) && value > 0 && value <= Number.MAX_SAFE_INTEGER;
export function validPreparedYield(value) {
  return value == null || (typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === 2 && positive(value.grams) && positive(value.liters));
}
export function preparedLitersForPack(product) {
  const yieldInfo = product?.preparedYield;
  if (product?.packUnit !== 'g' || !positive(product.packSize) || !yieldInfo || !validPreparedYield(yieldInfo)) return null;
  const liters = product.packSize / yieldInfo.grams * yieldInfo.liters;
  return positive(liters) ? liters : null;
}
export function gramsForPreparedVolume(product, milliliters) {
  const yieldInfo = product?.preparedYield;
  if (preparedLitersForPack(product) === null || !positive(milliliters)) return null;
  const grams = milliliters / 1000 / yieldInfo.liters * yieldInfo.grams;
  return positive(grams) ? grams : null;
}
