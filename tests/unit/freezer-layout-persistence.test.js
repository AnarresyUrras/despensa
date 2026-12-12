import { describe, expect, test } from 'vitest';
import { normalize, fromRows, toRows } from '../../src/domain/householdData.js';
import { createFreezerLayout, renameFreezerCompartment } from '../../src/features/freezer/freezerLayoutRules.js';
import { captureMutationBase } from '../../src/services/outbox/mutationPreparation.js';
import { createOutboxScope, OPERATION_TYPES } from '../../src/services/outbox/operationContract.js';
import { loadHouseholdPages } from '../../src/services/cloudPagination.js';

const household = '00000000-0000-4000-8000-000000000002';
const operation = '00000000-0000-4000-8000-000000000003';
const scope = createOutboxScope('https://fictional.example',
  '00000000-0000-4000-8000-000000000001', household);
const now = 1797000000000;
function makeLayout() {
  let id = 0;
  return createFreezerLayout({ name: 'Fictional freezer', levels: 2, rows: 3, columns: 1 }, () => String(++id));
}
function row(layout) {
  return { id: layout.id, kind: 'freezer_layout', data: layout, seq: 1 };
}

describe('FREEZER-01: shared layout persistence', () => {
  test('legacy households and local snapshots have an empty layout list', () => {
    expect(normalize({}).freezerLayouts).toEqual([]);
    expect(fromRows([]).freezerLayouts).toEqual([]);
  });

  test('round trips a shared layout without changing compartment identity', () => {
    const layout = makeLayout();
    const data = normalize({ categories: [], freezerLayouts: [layout] });
    const rows = toRows(data, household, 'fictional-client');
    expect(rows).toEqual([{ id: layout.id, kind: 'freezer_layout', data: layout,
      household_id: household, client: 'fictional-client' }]);
    expect(fromRows(rows)).toEqual(data);
    expect(normalize(JSON.parse(JSON.stringify(data)))).toEqual(data);
  });

  test('queues a layout creation using the existing scoped mutation contract', () => {
    const layout = makeLayout();
    const view = fromRows([]);
    const draft = captureMutationBase([], view).prepareDraft(scope,
      { ...view, freezerLayouts: [layout] }, operation, now);
    expect(draft.type).toBe(OPERATION_TYPES.HOUSEHOLD_MUTATION);
    expect(draft.householdId).toBe(household);
    expect(draft.payload.request.p_payload.changes).toEqual([
      { id: layout.id, kind: 'freezer_layout', expected: null, next: layout }
    ]);
  });

  test('a rename uses the confirmed original as its concurrency precondition', () => {
    const layout = makeLayout();
    const rows = [row(layout)];
    const view = fromRows(rows);
    const next = renameFreezerCompartment(layout, layout.compartments[0].id, 'Meals');
    const draft = captureMutationBase(rows, view).prepareDraft(scope,
      { ...view, freezerLayouts: [next] }, operation, now);
    expect(draft.payload.request.p_payload.changes).toEqual([
      { id: layout.id, kind: 'freezer_layout', expected: layout, next }
    ]);
  });

  test('queues a layout removal without rewriting meal or catalog rows', () => {
    const layout = makeLayout();
    const rows = [row(layout), { id: 'meal-1', kind: 'meal', seq: 2,
      data: { id: 'meal-1', name: 'Fictional meal', portions: 0, small: 0 } }];
    const view = fromRows(rows);
    const draft = captureMutationBase(rows, view).prepareDraft(scope,
      { ...view, freezerLayouts: [] }, operation, now);
    expect(draft.payload.request.p_payload.changes).toEqual([
      { id: layout.id, kind: 'freezer_layout', expected: layout, next: null }
    ]);
  });

  test('cloud pagination loads the layout alongside existing records', async () => {
    const layout = makeLayout();
    const rows = [row(layout)];
    let reads = 0;
    const query = {
      select: () => query, eq: () => query, gt: () => query, limit: () => query,
      order: async () => ({ data: reads++ === 0 ? rows : [], error: null })
    };
    const client = { from: () => query };
    expect(await loadHouseholdPages(client, household)).toEqual(rows);
    expect(reads).toBe(2);
  });
});
