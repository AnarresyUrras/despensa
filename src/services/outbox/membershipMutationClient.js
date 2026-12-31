import { isNormalizedInventoryWorkflow } from '../inventoryWorkflows.js';

// This adapter only changes the transport of a verified, membership-scoped
// normalized operation. The original durable operation and its receipt
// validation remain untouched. No fallback to a legacy RPC on any error.
export function membershipMutationClient(client, scope) {
  if (!scope?.membershipId) return client;
  async function send(name, request) {
    const result = await client.rpc(name, request);
    // A membership rejection could arrive on a retry of an earlier committed
    // write. Keep the queue recoverable; never classify it as a proven failure.
    return result.error?.code === '42501'
      ? { ...result, error: { code: 'MEMBERSHIP_SCOPE_UNCONFIRMED' } }
      : result;
  }
  return {
    rpc(workflow, request) {
      if (request?.p_household_id !== scope.householdId) throw new TypeError('Outbox household scope mismatch');
      if (workflow === 'reconcile_inventory_consumption') {
        return send('reconcile_membership_inventory_consumption', {
          p_household_id: scope.householdId,
          p_membership_id: scope.membershipId
        });
      }
      if (!isNormalizedInventoryWorkflow(workflow)) throw new TypeError('Unsupported membership-scoped operation');
      return send('run_membership_inventory_workflow', {
        p_household_id: scope.householdId,
        p_membership_id: scope.membershipId,
        p_operation_id: request.p_operation_id,
        p_workflow: workflow,
        p_payload: workflow === 'register_normalized_purchase' ? request.p_purchase : request.p_payload
      });
    }
  };
}
