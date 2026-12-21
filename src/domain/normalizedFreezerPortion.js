export function isFreezerPortionAdjustment(payload) {
  return payload !== null && typeof payload === 'object' && !Array.isArray(payload) &&
    Object.keys(payload).length === 3 &&
    typeof payload.mealId === 'string' && payload.mealId.trim().length > 0 && payload.mealId.length <= 1024 &&
    (['M', 'S', 'any'].includes(payload.size)) && (payload.delta === 1 || payload.delta === -1);
}

const address = (value, extra = []) => value !== null && typeof value === 'object' &&
  Object.keys(value).length === 2 + extra.length &&
  ['location', 'box'].every(key => typeof value[key] === 'string') &&
  extra.every(key => Number.isSafeInteger(value[key]) && value[key] >= 0);
export function isFreezerPortionTransfer(value) {
  return value !== null && typeof value === 'object' && Object.keys(value).length === 5 &&
    typeof value.id === 'string' && value.id.trim().length > 0 && value.id.length <= 1024 &&
    Number.isSafeInteger(value.total) && value.total > 0 &&
    address(value.source) && address(value.destination) &&
    Array.isArray(value.expectedLocations) && value.expectedLocations.length > 0 &&
    value.expectedLocations.every(entry => address(entry, ['medium', 'small']));
}
