import { test } from 'vitest';
import assert from 'node:assert/strict';
import { applyCookedBatchOperation } from '../../src/domain/cookedBatchOperations.js';

const source = () => ({ products: [], stockBatches: [], recipes: [{ id: 'soup', name: 'Soup', pdfPath: 'recipe.pdf' }],
  cookedBatches: [
    { id: 'early', recipeId: 'soup', medium: 3, small: 2, preparedOn: '2026-01-01', frozenOn: '2026-01-02', location: 'A', box: '1' },
    { id: 'late', recipeId: 'soup', medium: 4, small: 1, preparedOn: '2026-02-01', frozenOn: '2026-02-02', location: 'B', box: '2' }
  ], plan: [{ id: 'plan:2027-01-01', recipeId: 'soup', done: false, portions: 3, allocations: [{ batchId: 'early', medium: 2, small: 1 }] }], freezerLog: [] });
const base = { recipeId: 'soup', operationId: 'op', timestamp: '2026-12-11T12:00:00.000Z', actorName: 'fictional' };
const consume = (data, options = {}) => applyCookedBatchOperation(data, { ...base, action: 'consume', size: 'M', quantity: 2, batchId: null, ...options });
const move = (data, options = {}) => applyCookedBatchOperation(data, { ...base, action: 'move', batchId: 'early', medium: 1, small: 1, location: 'C', box: '3', expected: data.cookedBatches[0], ...options });

test('consumes oldest unreserved portions across batches without changing source', () => {
  const data = source(); const before = structuredClone(data); const result = consume(data);
  assert.deepEqual(result.data.cookedBatches.map(b => b.medium), [2, 3]);
  assert.deepEqual(result.movements.map(m => [m.batchId, m.qty]), [['early', 1], ['late', 1]]);
  assert.deepEqual(result.data.plan, before.plan); assert.deepEqual(result.data.recipes, before.recipes); assert.deepEqual(data, before);
});
test('manual selection cannot consume a reserved portion or silently choose another batch', () => {
  const data = source(); const before = structuredClone(data);
  assert.throws(() => consume(data, { batchId: 'early', quantity: 2 }), /unreserved/);
  assert.deepEqual(data, before);
  assert.deepEqual(consume(data, { batchId: 'late', quantity: 1, size: 'S' }).data.cookedBatches.map(b => b.small), [2, 0]);
});
test('insufficient total, invalid size and invalid quantities leave source untouched', () => {
  const data = source(); const before = structuredClone(data);
  for (const options of [{ quantity: 6 }, { quantity: -1 }, { quantity: 0 }, { size: 'L' }, { quantity: 1.5 }]) assert.throws(() => consume(data, options));
  assert.deepEqual(data, before);
});
test('completed plans are not active reservations', () => {
  const data = source(); data.plan[0].done = true;
  assert.equal(consume(data, { quantity: 3, batchId: 'early' }).data.cookedBatches[0].medium, 0);
});
test('rejects invalid allocation totals, duplicate allocations and over-reservation', () => {
  for (const allocations of [[{ batchId: 'early', medium: 3, small: 1 }], [{ batchId: 'early', medium: 4, small: 0 }], [{ batchId: 'missing', medium: 2, small: 1 }], [{ batchId: 'early', medium: 1, small: 1 }, { batchId: 'early', medium: 1, small: 0 }]]) {
    const data = source(); data.plan[0].allocations = allocations; assert.throws(() => consume(data));
  }
  const data = source(); data.plan.push({ ...data.plan[0], id: 'plan:2027-01-02' }); assert.throws(() => consume(data));
});
test('partial move preserves all original dates and creates a traceable child', () => {
  const data = source(); const result = move(data); const child = result.data.cookedBatches[2];
  assert.deepEqual(child, { ...data.cookedBatches[0], id: 'cooked-batch:op', parentBatchId: 'early', medium: 1, small: 1, location: 'C', box: '3' });
  assert.deepEqual(result.data.cookedBatches[0], { ...data.cookedBatches[0], medium: 2, small: 1 });
  assert.deepEqual(result.data.plan, data.plan); assert.equal(result.movements[0].sourceBatchId, 'early');
});
test('whole move preserves identity and allocations, including reserved portions', () => {
  const data = source(); const result = move(data, { medium: 3, small: 2 });
  assert.equal(result.data.cookedBatches.length, 2);
  assert.deepEqual(result.data.cookedBatches[0], { ...data.cookedBatches[0], location: 'C', box: '3' });
  assert.deepEqual(result.data.plan, data.plan);
});
test('split rejects reserved portions, stale expected state and ID collisions', () => {
  const data = source(); const before = structuredClone(data);
  assert.throws(() => move(data, { medium: 2 }), /reserved/i);
  assert.throws(() => move(data, { expected: { ...data.cookedBatches[0], medium: 4 } }), /changed/);
  assert.throws(() => move({ ...data, categories: [{ id: 'cooked-batch:op' }] }), /identity/);
  assert.deepEqual(data, before);
});
