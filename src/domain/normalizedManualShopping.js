export const manualShoppingId = operationId => 'manual-shopping:' + operationId;

export function isManualShoppingAdd(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === 1 && Object.hasOwn(value, 'name') &&
    typeof value.name === 'string' && value.name.length > 0 && value.name === value.name.trim() &&
    [...value.name].length <= 300 && !/\p{Cc}/u.test(value.name));
}
