import { describe, expect, test } from 'vitest';
import { createInventoryWorkflow, confirmInventoryWorkflow, workflowRecords } from '../../src/services/inventoryWorkflows.js';
import { createInventoryOutboxDraft, createOutboxScope, OPERATION_TYPES } from '../../src/services/outbox/operationContract.js';

const householdId = '00000000-0000-4000-8000-000000000003';
const userId = '00000000-0000-4000-8000-000000000001';
const payload = () => ({ id: 'meal-test', expectedLocations: [{ location: 'Large', box: 'freezer-box:a', medium: 8, small: 2 }],
  source: { location: 'Large', box: 'freezer-box:a' }, destination: { location: 'Small', box: 'freezer-box:b' }, medium: 2, small: 0 });
const receipt = () => ({ action: 'transfer_meal_portions', records: [{ id: 'meal-test', kind: 'meal' }], used: [], missing: [], replayed: false });
const operation = () => createInventoryWorkflow(householdId, 'transfer_meal_portions', payload());

describe('FREEZER-01: atomic transfer contract', () => {
  test('persists one immutable request including the expected source distribution', () => {
    const op = operation();
    const draft = createInventoryOutboxDraft(createOutboxScope('https://fictional.example', userId, householdId), op);
    expect(draft.type).toBe(OPERATION_TYPES.INVENTORY_WORKFLOW);
    expect(draft.payload.rpc).toBe('transfer_meal_portions');
    expect(draft.payload.request).toEqual(op.request);
    op.request.p_payload.medium = 4;
    expect(draft.payload.request.p_payload.medium).toBe(2);
  });
  test('reconciles exactly the transferred meal for both a new and a replayed receipt', async () => {
    for (const replayed of [false, true]) {
      const op = operation();
      await confirmInventoryWorkflow({ rpc: async (name, request) => {
        expect(name).toBe('transfer_meal_portions');
        expect(request).toEqual(op.request);
        return { data: { ...receipt(), replayed }, error: null };
      } }, op);
      expect(op.confirmed).toBe(true);
      expect([...workflowRecords(op)]).toEqual([['meal-test', 'meal']]);
    }
  });
  test('rejects receipts that claim another meal, a stock record or a movement', async () => {
    for (const records of [[{ id: 'other', kind: 'meal' }], [{ id: 'meal-test', kind: 'stock' }], [...receipt().records, { id: 'log', kind: 'log' }]]) {
      const op = operation();
      await expect(confirmInventoryWorkflow({ rpc: async () => ({ data: { ...receipt(), records }, error: null }) }, op)).rejects.toThrow('Invalid portion transfer receipt');
      expect(op.confirmed).toBe(false);
    }
  });
});
