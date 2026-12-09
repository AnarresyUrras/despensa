// A completed plan is its own idempotency key. Read current rows, never a cached receipt.
export async function completeMealPlan(client, householdId, planId) {
  const { data, error } = await client.rpc('complete_meal_plan', {
    p_household_id: householdId, p_plan_id: planId
  });
  if (error) throw error;
  if (!['completed', 'already_completed', 'missing', 'not_due'].includes(data?.status) ||
      !(data.meal_id === null || typeof data.meal_id === 'string') ||
      !(data.movement_id === null || typeof data.movement_id === 'string') ||
      !(data.shortfall === null || (Number.isSafeInteger(data.shortfall) && data.shortfall >= 0))) {
    throw new Error('Ungültige Bestätigung des Essensplans.');
  }
  return data;
}

export function planCompletionRows(planId, receipt) {
  const expected = new Map([[planId, 'plan']]);
  if (receipt.meal_id) expected.set(receipt.meal_id, 'meal');
  if (receipt.movement_id) expected.set(receipt.movement_id, 'log');
  return expected;
}

export async function readPlanCompletion(client, householdId, expected) {
  const { data, error } = await client.from('household_items')
    .select('id,kind,data').eq('household_id', householdId).in('id', [...expected.keys()]);
  if (error) throw error;
  if (!Array.isArray(data) || data.some(row => expected.get(row.id) !== row.kind || row.data?.id !== row.id) ||
      new Set(data.map(row => row.id)).size !== data.length) {
    throw new Error('Ungültige Cloud-Antwort.');
  }
  return { rows: data, missing: [...expected].filter(([id]) => !data.some(row => row.id === id)) };
}
