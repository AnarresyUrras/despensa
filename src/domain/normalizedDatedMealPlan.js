const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 1024;
export function isDatedMealPlanDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value) || value.startsWith('0000')) return false;
  const parsed = new Date(value + 'T00:00:00.000Z');
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function isDatedMealPlanMutation(payload) {
  if (!record(payload) || Object.keys(payload).length !== 4 || !isDatedMealPlanDay(payload.date)) return false;
  const { date, expected, mealId, portions } = payload;
  if (expected !== null && (!record(expected) || expected.id !== 'plan:' + date ||
      expected.date !== date || expected.done !== false)) return false;
  return mealId === null ? expected !== null && portions === null :
    id(mealId) && Number.isSafeInteger(portions) && portions > 0;
}

export function isDatedMealPlanHistoryCleanup(payload) {
  if (!record(payload) || Object.keys(payload).length !== 1 || !Array.isArray(payload.entries) ||
      payload.entries.length < 1 || payload.entries.length > 100) return false;
  return payload.entries.every(entry => record(entry) && id(entry.id) && isDatedMealPlanDay(entry.date) && entry.done === true) &&
    new Set(payload.entries.map(entry => entry.id)).size === payload.entries.length;
}

export function isDatedMealPlanCompletion(payload) {
  if (!record(payload) || Object.keys(payload).length !== 2 || !id(payload.planId)) return false;
  const { expected } = payload;
  return record(expected) && expected.id === payload.planId && isDatedMealPlanDay(expected.date) &&
    expected.done === false && id(expected.mealId) && Number.isSafeInteger(expected.portions) && expected.portions > 0;
}
