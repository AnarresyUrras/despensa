// A positive stock write can be rejected by the server's consumption guard.
// That exact rejection proves the inventory operation rolled back. Catch-up
// uses the server date and occurrence cursor; retry the immutable request once.
// Do not treat other serialization errors or unknown transport outcomes as
// proof of a pending consumption rule.
const pendingConsumptionMessages = new Set([
  'Pending automatic consumption; reconcile inventory before replenishing',
  'Pending automatic consumption; reconcile inventory before editing the product rule'
]);

export async function rpcWithConsumptionReconciliation(client, rpc, request, isCurrent = () => true) {
  const result = await client.rpc(rpc, request);
  if (result.error?.code !== '40001' ||
      !pendingConsumptionMessages.has(result.error.message) || !isCurrent()) return result;

  const reconciliation = await client.rpc('reconcile_inventory_consumption', {
    p_household_id: request.p_household_id
  });
  if (reconciliation.error) throw reconciliation.error;
  if (!Array.isArray(reconciliation.data)) {
    throw new Error('Ungültige Bestätigung des automatischen Verbrauchs.');
  }
  // The account/household may have changed while catch-up was in flight.
  if (!isCurrent()) return result;
  // The original compare-and-set snapshot and operation UUID remain intact.
  // A stale absolute edit/purchase must be rejected and reviewed, not rebased.
  return client.rpc(rpc, request);
}
