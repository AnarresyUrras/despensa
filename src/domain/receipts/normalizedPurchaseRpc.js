import { prepareNormalizedPurchase } from './normalizedPurchaseInput.js';

// Keep the operation ID and prepared request stable across transport retries.
// A duplicate receipt is a business conflict, not a transport retry.
export async function registerNormalizedPurchase(client, householdId, operationId, request) {
  if (!householdId || !operationId) throw new TypeError('Household and operation identity required');
  const { data, error } = await client.rpc('register_normalized_purchase', {
    p_household_id: householdId,
    p_operation_id: operationId,
    p_purchase: request
  });
  if (error) throw error;
  if (!data?.purchase || !Array.isArray(data.stockIds)) {
    throw new Error('Invalid normalized purchase response');
  }
  return data;
}

export function prepareNormalizedPurchaseOperation(householdId, operationId, draft, snapshot) {
  if (!householdId || snapshot.householdId !== householdId || !operationId) {
    throw new TypeError('Purchase household identity mismatch');
  }
  return { householdId, operationId, request: prepareNormalizedPurchase(draft, snapshot) };
}
