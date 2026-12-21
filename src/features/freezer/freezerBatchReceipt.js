const clear = 'clear_normalized_freezer_batch';
const create = 'create_normalized_freezer_batch';
const edit = 'edit_normalized_freezer_ingredient';

export function verifyFreezerBatchReceipt(workflow, request, receipt, actual) {
  const { p_payload: payload, p_operation_id: op } = request;
  const id = workflow === create ? payload.meal?.id : payload.id;
  const invalid = () => { throw new Error('Invalid freezer batch receipt'); };
  if (!id || receipt.mealId !== id || typeof receipt.replayed !== 'boolean' || actual.get(id) !== 'meal') invalid();

  if (workflow === clear) {
    if (receipt.quantity !== payload.expected?.portions || actual.size !== 2 ||
      actual.get('op:' + op) !== 'log') invalid();
  } else if (workflow === edit) {
    if (actual.size !== 1) invalid();
  } else if (workflow === create) {
    const prefix = 'workflow:' + op + ':';
    if (id !== op || actual.get(prefix + '1') !== 'log' ||
      !Array.isArray(receipt.used) || receipt.used.some(value => typeof value !== 'string') ||
      !Array.isArray(receipt.missing) || receipt.missing.some(value =>
        !value || typeof value.name !== 'string' || !Number.isFinite(value.qty) || value.qty <= 0) ||
      !Array.isArray(receipt.review) || receipt.review.some(value => typeof value !== 'string') ||
      [...actual].some(([key, kind]) => !(
        (key === id && kind === 'meal') || kind === 'stock' ||
        (kind === 'log' && key.startsWith(prefix) && /^[1-9][0-9]*$/u.test(key.slice(prefix.length)))
      )) || (payload.meal.freezerItemType === 'ingredient' &&
        (actual.size !== 2 || receipt.used.length || receipt.missing.length || receipt.review.length))) invalid();
  } else {
    invalid();
  }
  return actual;
}
