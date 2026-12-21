const requirementId = id => typeof id === 'string' && id.length <= 1024 && /^(auto|rez):\S/u.test(id);
const validName = name => typeof name === 'string' && name.trim().length > 0 && name.length <= 400;
const validQuantity = qty => Number.isFinite(qty) && qty > 0 && qty <= Number.MAX_SAFE_INTEGER;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value, fields) => Object.keys(value).every(key => fields.includes(key));

export function isShoppingVisibilityPayload(value) {
  if (!object(value) || !requirementId(value.id)) return false;
  if (value.hidden === true) {
    return only(value, ['id', 'hidden', 'name', 'qty']) && validName(value.name) && validQuantity(value.qty);
  }
  const decision = value.expected;
  return value.hidden === false && only(value, ['id', 'hidden', 'expected']) &&
    object(decision) && decision.id === 'dismiss:' + value.id && decision.dismissalFor === value.id &&
    decision.auto === true && decision.done === false && Number.isFinite(decision.dismissedUntil);
}

export const canHideShoppingSuggestion = item => item?.auto === true && item.done === false &&
  item.checked !== true && requirementId(item.id) && validName(item.name) && validQuantity(item.qty);
