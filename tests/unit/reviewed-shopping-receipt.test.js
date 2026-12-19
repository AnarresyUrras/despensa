import { test, expect, vi } from 'vitest';
import { createInventoryWorkflow, confirmInventoryWorkflow } from '../../src/services/inventoryWorkflows.js';
import { createInventoryOutboxDraft, createOutboxScope } from '../../src/services/outbox/operationContract.js';

test('durable workflow accepts only the exact affected rows and confirmed quantities', async () => {
  const id = '9d845914-8a0d-4ed1-bf4b-a7772b154524';
  const household = 'c8c0ce0b-ed02-44b2-80c2-d8af555ef0ae';
  const payload = { shopping: { id: 'list-1', qty: 2000, unit: 'g' },
    target: { stockId: null, unit: 'Dosen', packSize: 400, packUnit: 'g' }, packages: 2 };
  const operation = createInventoryWorkflow(household, 'confirm_reviewed_shopping_purchase', payload, id);
  const scope = createOutboxScope('https://fictional.supabase.co', 'c8c0ce0b-ed02-44b2-80c2-d8af555ef0af', household);
  expect(createInventoryOutboxDraft(scope, operation).payload.rpc).toBe(operation.workflow);
  const receipt = { action: operation.workflow, replayed: false, used: [], missing: [], addedPackages: 2, remainingQuantity: 1200,
    records: [{ id: 'reviewed-stock:' + id, kind: 'stock' }, { id: 'list-1', kind: 'shopping' }, { id: 'workflow:' + id + ':1', kind: 'log' }] };
  const rpc = vi.fn(async () => ({ data: { ...receipt, remainingQuantity: 0 }, error: null }));
  await expect(confirmInventoryWorkflow({ rpc }, operation)).rejects.toThrow('Invalid reviewed shopping purchase receipt');
  expect(operation.confirmed).toBe(false);
  rpc.mockResolvedValueOnce({ data: { ...receipt, records: receipt.records.slice(0, 1) }, error: null });
  await expect(confirmInventoryWorkflow({ rpc }, operation)).rejects.toThrow('Invalid reviewed shopping purchase receipt');
  rpc.mockResolvedValueOnce({ data: receipt, error: null });
  await confirmInventoryWorkflow({ rpc }, operation);
  expect(operation.confirmed).toBe(true);
  expect(rpc).toHaveBeenLastCalledWith(operation.workflow, operation.request);
});

test('linked receipt reconciles the derived requirement and its separate check decision', async () => {
  const id = '9d845914-8a0d-4ed1-bf4b-a7772b154524';
  const household = 'c8c0ce0b-ed02-44b2-80c2-d8af555ef0ae';
  const payload = { shopping: { id: 'auto:s1', qty: 4, unit: 'Dosen', automatic: true, stockId: 's1' },
    target: { stockId: 's1', unit: 'Dosen', packSize: null, packUnit: null }, packages: 2 };
  const operation = createInventoryWorkflow(household, 'confirm_reviewed_shopping_purchase', payload, id);
  const receipt = { action: operation.workflow, replayed: false, used: [], missing: [], addedPackages: 2, remainingQuantity: 2,
    records: [{ id: 's1', kind: 'stock' }, { id: 'auto:s1', kind: 'shopping' }, { id: 'workflow:' + id + ':1', kind: 'log' }] };
  const rpc = vi.fn(async () => ({ data: receipt, error: null }));
  await expect(confirmInventoryWorkflow({ rpc }, operation)).rejects.toThrow('Invalid reviewed shopping purchase receipt');
  rpc.mockResolvedValueOnce({ data: { ...receipt, records: [...receipt.records, { id: 'check:auto:s1', kind: 'shopping' }] }, error: null });
  await confirmInventoryWorkflow({ rpc }, operation);
  expect(operation.confirmed).toBe(true);
});
