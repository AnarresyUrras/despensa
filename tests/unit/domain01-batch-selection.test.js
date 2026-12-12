import { test } from 'vitest';
import assert from 'node:assert/strict';
import { selectStockBatches, selectCookedBatches } from '../../src/domain/batchSelection.js';

const stock = (id, expiry, extra = {}) => ({
  id, productId: 'product-rice', expiry, closed: 2, opened: 1, ...extra
});
const cooked = (id, preparedOn, extra = {}) => ({
  id, recipeId: 'recipe-soup', preparedOn, medium: 2, small: 1, ...extra
});

const asOf = '2026-12-11';

test('FEFO excludes expired, depleted and unrelated stock and sorts unknown dates last', () => {
  const batches = [
    stock('unknown', null), stock('later', '2027-01-01'),
    stock('expired', '2026-12-10'), stock('today', asOf),
    stock('empty', asOf, { closed: 0, opened: 0 }),
    stock('other', asOf, { productId: 'product-other' })
  ];
  const before = structuredClone(batches);
  assert.deepEqual(selectStockBatches(batches, 'product-rice', asOf), [
    { batchId: 'today', closed: 2, opened: 1 },
    { batchId: 'later', closed: 2, opened: 1 },
    { batchId: 'unknown', closed: 2, opened: 1 }
  ]);
  assert.deepEqual(batches, before);
});

test('FEFO breaks equal and unknown expiry ties by stable ID regardless of input order', () => {
  const batches = [stock('b', asOf), stock('z', null), stock('a', asOf), stock('y', null)];
  const expected = ['a', 'b', 'y', 'z'];
  for (const input of [batches, [...batches].reverse()]) {
    assert.deepEqual(selectStockBatches(input, 'product-rice', asOf).map(x => x.batchId), expected);
  }
});

test('FEFO rejects invalid quantities, dates, duplicate IDs and missing comparison date', () => {
  for (const batch of [stock('a', '2026-02-29'), stock('a', asOf, { opened: -1 }), stock('a', asOf, { closed: 0.5 })]) {
    assert.throws(() => selectStockBatches([batch], 'product-rice', asOf));
  }
  assert.throws(() => selectStockBatches([stock('a', asOf), stock('a', null)], 'product-rice', asOf));
  assert.throws(() => selectStockBatches([], 'product-rice', null));
});

test('FIFO selects only the requested portion size and orders unknown dates last', () => {
  const batches = [
    cooked('unknown', null), cooked('later', '2026-12-01'),
    cooked('oldest', '2026-10-01', { small: 0 }), cooked('early', '2026-11-01'),
    cooked('empty', '2026-09-01', { medium: 0, small: 0 }),
    cooked('other', '2026-01-01', { recipeId: 'recipe-other' })
  ];
  const before = structuredClone(batches);
  assert.deepEqual(selectCookedBatches(batches, 'recipe-soup', 'S'), [
    { batchId: 'early', available: 1 }, { batchId: 'later', available: 1 },
    { batchId: 'unknown', available: 1 }
  ]);
  assert.deepEqual(selectCookedBatches(batches, 'recipe-soup', 'M').map(x => x.batchId),
    ['oldest', 'early', 'later', 'unknown']);
  assert.deepEqual(batches, before);
});

test('FIFO aggregates reservations per batch and size without substituting portions', () => {
  const batches = [cooked('a', '2026-11-01', { medium: 3 }), cooked('b', '2026-11-01')];
  const reservations = [
    { batchId: 'a', medium: 1, small: 0 }, { batchId: 'a', medium: 1, small: 1 },
    { batchId: 'b', medium: 2, small: 0 }
  ];
  const before = structuredClone(reservations);
  assert.deepEqual(selectCookedBatches(batches, 'recipe-soup', 'M', reservations), [{ batchId: 'a', available: 1 }]);
  assert.deepEqual(selectCookedBatches(batches, 'recipe-soup', 'S', reservations), [{ batchId: 'b', available: 1 }]);
  assert.deepEqual(reservations, before);
});

test('FIFO uses stable ID tie-breaking for equal or unknown preparation dates', () => {
  const batches = [cooked('z', null), cooked('b', asOf), cooked('y', null), cooked('a', asOf)];
  assert.deepEqual(selectCookedBatches(batches, 'recipe-soup', 'M').map(x => x.batchId), ['a', 'b', 'y', 'z']);
  assert.deepEqual(selectCookedBatches([...batches].reverse(), 'recipe-soup', 'M').map(x => x.batchId), ['a', 'b', 'y', 'z']);
});

test('FIFO rejects invalid sizes, dates, quantities and duplicate batch identifiers', () => {
  const batch = cooked('a', asOf);
  assert.throws(() => selectCookedBatches([batch], 'recipe-soup', 'L'));
  assert.throws(() => selectCookedBatches([cooked('a', '2026-04-31')], 'recipe-soup', 'M'));
  assert.throws(() => selectCookedBatches([cooked('a', asOf, { small: -1 })], 'recipe-soup', 'M'));
  assert.throws(() => selectCookedBatches([batch, batch], 'recipe-soup', 'M'));
});

test('FIFO rejects overbooking, invalid reservation counts and orphan allocations', () => {
  const batch = cooked('a', asOf);
  for (const reservations of [
    [{ batchId: 'a', medium: 2, small: 0 }, { batchId: 'a', medium: 1, small: 0 }],
    [{ batchId: 'a', medium: 0, small: 2 }],
    [{ batchId: 'a', medium: -1, small: 0 }],
    [{ batchId: 'unknown', medium: 1, small: 0 }]
  ]) {
    assert.throws(() => selectCookedBatches([batch], 'recipe-soup', 'M', reservations));
  }
});

test('empty inventory returns no selection', () => {
  assert.deepEqual(selectStockBatches([], 'product-rice', asOf), []);
  assert.deepEqual(selectCookedBatches([], 'recipe-soup', 'S'), []);
});
