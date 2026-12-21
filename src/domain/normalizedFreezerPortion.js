export function isFreezerPortionAdjustment(payload) {
  return payload !== null && typeof payload === 'object' && !Array.isArray(payload) &&
    Object.keys(payload).length === 3 &&
    typeof payload.mealId === 'string' && payload.mealId.trim().length > 0 && payload.mealId.length <= 1024 &&
    (payload.size === 'M' || payload.size === 'S') && (payload.delta === 1 || payload.delta === -1);
}
