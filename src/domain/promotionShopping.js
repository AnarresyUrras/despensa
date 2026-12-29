export const promotionShoppingId = operationId => 'offer-shopping:' + operationId;
export function isPromotionShoppingAdd(payload) {
  return Boolean(payload && typeof payload === 'object' && !Array.isArray(payload) &&
    Object.keys(payload).length === 3 &&
    typeof payload.id === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(payload.id) &&
    Number.isInteger(payload.revision) && payload.revision > 0 && payload.revision <= 2147483647 &&
    Number.isInteger(payload.packages) && payload.packages >= 1 && payload.packages <= 1000);
}
