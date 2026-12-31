import { describe, expect, it, vi } from 'vitest';
import { membershipMutationClient } from '../../src/services/outbox/membershipMutationClient.js';
import { rpcWithConsumptionReconciliation } from '../../src/services/consumptionReconciliation.js';
import { classifyOutboxError } from '../../src/services/outbox/operationLifecycle.js';

const scope = { householdId: 'home', membershipId: 'instance' };
const base = { p_household_id: 'home', p_operation_id: 'operation' };
describe('membership mutation client', () => {
  it('leaves unscoped legacy requests on their exact existing client', () => {
    const client = { rpc: vi.fn() };
    expect(membershipMutationClient(client, { householdId: 'home' })).toBe(client);
  });

  it('passes the normalized receipt purchase payload and pinned instance without changing the durable request', async () => {
    const client = { rpc: vi.fn().mockResolvedValue({ data: { purchase: {} } }) };
    const request = Object.freeze({ ...base, p_purchase: Object.freeze({ id: 'purchase' }) });
    await membershipMutationClient(client, scope).rpc('register_normalized_purchase', request);
    expect(client.rpc).toHaveBeenCalledExactlyOnceWith('run_membership_inventory_workflow', {
      ...base, p_membership_id: 'instance', p_workflow: 'register_normalized_purchase', p_payload: { id: 'purchase' }
    });
    expect(request).not.toHaveProperty('p_membership_id');
  });

  it('never sends another household or legacy mutation under a pinned scope', () => {
    const client = { rpc: vi.fn() };
    const scoped = membershipMutationClient(client, scope);
    expect(() => scoped.rpc('add_normalized_manual_shopping_item', { ...base, p_household_id: 'other' })).toThrow(/scope mismatch/);
    expect(() => scoped.rpc('apply_household_mutation', base)).toThrow(/Unsupported/);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it('revalidates consumption reconciliation and retries the original immutable request with the same instance', async () => {
    const pending = { error: { code: '40001', message: 'Pending automatic consumption; reconcile inventory before replenishing' } };
    const receipt = { data: { action: 'mutate_normalized_restock_shopping_item' } };
    const client = { rpc: vi.fn().mockResolvedValueOnce(pending).mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce(receipt) };
    const request = Object.freeze({ ...base, p_payload: Object.freeze({ mode: 'purchase' }) });
    const guarded = membershipMutationClient(client, scope);
    expect(await rpcWithConsumptionReconciliation(guarded, 'mutate_normalized_restock_shopping_item', request)).toBe(receipt);
    expect(client.rpc.mock.calls).toEqual([
      ['run_membership_inventory_workflow', { ...base, p_membership_id: 'instance', p_workflow: 'mutate_normalized_restock_shopping_item', p_payload: { mode: 'purchase' } }],
      ['reconcile_membership_inventory_consumption', { p_household_id: 'home', p_membership_id: 'instance' }],
      ['run_membership_inventory_workflow', { ...base, p_membership_id: 'instance', p_workflow: 'mutate_normalized_restock_shopping_item', p_payload: { mode: 'purchase' } }]
    ]);
  });

  it('propagates stale membership denial with no legacy fallback or replay', async () => {
    const denied = { error: { code: '42501', message: 'Household membership required' } };
    const client = { rpc: vi.fn().mockResolvedValue(denied) };
    const request = { ...base, p_payload: { name: 'Fictional' } };
    const result = await rpcWithConsumptionReconciliation(membershipMutationClient(client, scope), 'add_normalized_manual_shopping_item', request);
    expect(result.error).toEqual({ code: 'MEMBERSHIP_SCOPE_UNCONFIRMED' });
    expect(classifyOutboxError(result.error)).toEqual({ kind: 'auth', code: 'AUTH_REQUIRED' });
    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.rpc.mock.calls[0][0]).toBe('run_membership_inventory_workflow');
  });
});
