import { test } from 'vitest';
import assert from 'node:assert/strict';
import { completeBatchCooking } from '../../src/domain/batchCooking.js';

const input = {
  recipeId: 'soup', cookId: 'cook:1', operationId: 'fictional-operation',
  medium: 3, small: 2, preparedOn: '2026-12-11',
  frozenOn: '2026-12-11', location: 'Freezer B', box: '2',
  timestamp: '2026-12-11T12:00:00.000Z', actorName: 'Fictional cook'
};

function fixture() {
  return {
    stock: [], freezerMeals: [],
    recipes: [{ id: 'soup', name: 'Soup', photoPath: 'fixture/photo.png',
      ingredients: [{ productId: 'rice', name: 'Rice', qty: 3 }] }],
    products: [{ id: 'rice', name: 'Rice', unit: 'Packungen' }],
    stockBatches: [
      { id: 'late', productId: 'rice', closed: 3, opened: 1, expiry: '2027-01-01' },
      { id: 'early', productId: 'rice', closed: 1, opened: 1, expiry: '2026-12-12' },
      { id: 'expired', productId: 'rice', closed: 8, opened: 0, expiry: '2026-12-10' }
    ],
    cookedBatches: [{ id: 'old', recipeId: 'soup', medium: 2, small: 1, preparedOn: '2020-01-01' }],
    cooks: [{ id: 'cook:1', recipeId: 'soup' }, { id: 'cook:2', recipeId: 'soup' }],
    plan: [{ id: 'plan:1', recipeId: 'soup', allocations: [{ batchId: 'old', medium: 1, small: 1 }] }],
    freezerLog: [{ id: 'historic', qty: 2 }]
  };
}

test('creates an independent batch and retains previous batches, recipes and reservations', () => {
  const before = fixture();
  const original = structuredClone(before);
  const { data } = completeBatchCooking(before, input);
  assert.deepEqual(before, original);
  assert.deepEqual(data.cookedBatches[0], before.cookedBatches[0]);
  assert.deepEqual(data.cookedBatches[1], { id: 'cooked-batch:fictional-operation', recipeId: 'soup', medium: 3, small: 2, preparedOn: input.preparedOn, frozenOn: input.frozenOn, location: input.location, box: input.box });
  assert.deepEqual(data.recipes, before.recipes);
  assert.deepEqual(data.plan, before.plan);
  assert.deepEqual(data.cooks, [before.cooks[1]]);
});

test('deducts eligible ingredients in FEFO order, opened before closed within each batch', () => {
  const { data, used, missing } = completeBatchCooking(fixture(), input);
  assert.deepEqual(data.stockBatches.map(b => [b.id, b.closed, b.opened]), [['late', 3, 0], ['early', 0, 0], ['expired', 8, 0]]);
  assert.deepEqual(used, ['Rice ×3']);
  assert.deepEqual(missing, []);
  assert.deepEqual(data.freezerLog.filter(x => x.scope === 'stock').map(x => [x.batchId, x.qty]), [['early', 2], ['late', 1]]);
  assert.equal(data.freezerLog.find(x => x.scope === 'freezer').batchId, 'cooked-batch:fictional-operation');
  assert.deepEqual(data.freezerLog.at(-1), { id: 'historic', qty: 2 });
});

test('reports shortages without consuming expired stock or inventing stock', () => {
  const before = fixture();
  before.recipes[0].ingredients[0].qty = 8;
  const { data, missing } = completeBatchCooking(before, input);
  assert.deepEqual(missing, [{ productId: 'rice', name: 'Rice', qty: 2 }]);
  assert.equal(data.stockBatches.find(x => x.id === 'expired').closed, 8);
});

test('records unlinked ingredients as missing without matching a product by name', () => {
  const before = fixture();
  before.recipes[0].ingredients = [{ productId: null, name: 'Rice', qty: 2 }];
  const { data, missing } = completeBatchCooking(before, input);
  assert.deepEqual(data.stockBatches, before.stockBatches);
  assert.deepEqual(missing, [{ productId: null, name: 'Rice', qty: 2 }]);
});

test('cooking with zero frozen portions consumes ingredients and creates no batch', () => {
  const before = fixture();
  const { data } = completeBatchCooking(before, { ...input, medium: 0, small: 0 });
  assert.deepEqual(data.cookedBatches, before.cookedBatches);
  assert.equal(data.freezerLog.some(x => x.scope === 'freezer'), false);
  assert.equal(data.cooks.length, 1);
  assert.equal(data.stockBatches[1].closed, 0);
});

test('recooking without a scheduled slot preserves unrelated slots', () => {
  const before = fixture();
  const { data } = completeBatchCooking(before, { ...input, cookId: null, frozenOn: null, location: null });
  assert.deepEqual(data.cooks, before.cooks);
  assert.equal(data.cookedBatches[1].frozenOn, null);
  assert.equal(data.cookedBatches[1].location, null);
});

test('rejects invalid counts, mismatched slots and incompatible units without mutations', () => {
  const before = fixture();
  const original = structuredClone(before);
  for (const change of [{ medium: -1 }, { small: 0.5 }, { cookId: 'missing' }, { preparedOn: '2026-02-30' }]) {
    assert.throws(() => completeBatchCooking(before, { ...input, ...change }));
    assert.deepEqual(before, original);
  }
  before.recipes[0].ingredients[0].unit = 'Dosen';
  assert.throws(() => completeBatchCooking(before, input), /unit/i);
  assert.equal(before.stockBatches[0].opened, 1);
});

test('rejects duplicate operation identities, dangling references and legacy state', () => {
  const before = fixture();
  const { data } = completeBatchCooking(before, input);
  assert.throws(() => completeBatchCooking(data, { ...input, cookId: null }));
  before.recipes[0].ingredients[0].productId = 'unknown';
  assert.throws(() => completeBatchCooking(before, input), /product/i);
  before.stock = [{ id: 'legacy' }];
  assert.throws(() => completeBatchCooking(before, input), /legacy/i);
});
