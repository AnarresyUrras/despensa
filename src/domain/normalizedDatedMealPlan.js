const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 1024;
function isDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value) || value.startsWith('0000')) return false;
  const parsed = new Date(value + 'T00:00:00.000Z');
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function isDatedMealPlanMutation(payload) {
  if (!record(payload) || Object.keys(payload).length !== 4 || !isDay(payload.date)) return false;
  const { date, expected, mealId, portions } = payload;
  if (expected !== null && (!record(expected) || expected.id !== 'plan:' + date ||
      expected.date !== date || expected.done !== false)) return false;
  return mealId === null ? expected !== null && portions === null :
    id(mealId) && Number.isSafeInteger(portions) && portions > 0;
}
