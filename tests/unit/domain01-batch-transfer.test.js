import { test } from 'vitest';
import assert from 'node:assert/strict';
import { transferStockBatch, transferCookedBatch } from '../../src/domain/batchTransfer.js';

const stock = {
  id: 'stock-a', productId: 'rice', closed: 5, opened: 2,
  expiry: '2027-01-15', location: 'Shelf A', notes: 'Fictional stock'
};
const cooked = {
  id: 'cooked-a', recipeId: 'soup', medium: 5, small: 3,
  preparedOn: '2026-12-01', frozenOn: null, location: 'Freezer A', box: '1'
};
const request = {
  batchId: stock.id, childId: 'stock-b', location: 'Shelf B', closed: 2, opened: 1
};
const cookedRequest = {
  batchId: cooked.id, childId: 'cooked-b', location: 'Freezer B', box: '2', medium: 2, small: 1
};

test('partial stock move conserves both quantity types, expiry and lineage', () => {
  const before = [stock];
  const snapshot = structuredClone(before);
  const result = transferStockBatch(before, request);
  assert.deepEqual(result, [
    { ...stock, closed: 3, opened: 1 },
    { ...stock, id: 'stock-b', closed: 2, opened: 1, location: 'Shelf B', parentBatchId: stock.id }
  ]);
  assert.deepEqual(before, snapshot);
});

test('whole stock move keeps its identity and existing lineage', () => {
  const source = { ...stock, parentBatchId: 'original' };
  assert.deepEqual(transferStockBatch([source], {
    batchId: source.id, closed: 5, opened: 2, location: 'Shelf B'
  }), [{ ...source, location: 'Shelf B' }]);
});

test('partial cooked move preserves dates, portion sizes and source box', () => {
  const before = [cooked];
  const snapshot = structuredClone(before);
  assert.deepEqual(transferCookedBatch(before, cookedRequest), [
    { ...cooked, medium: 3, small: 2 },
    { ...cooked, id: 'cooked-b', medium: 2, small: 1, location: 'Freezer B', box: '2', parentBatchId: cooked.id }
  ]);
  assert.deepEqual(before, snapshot);
});

test('whole cooked move preserves batch identity and active reservations', () => {
  const reservations = [{ batchId: cooked.id, medium: 3, small: 2 }];
  const snapshot = structuredClone(reservations);
  assert.deepEqual(transferCookedBatch([cooked], {
    batchId: cooked.id, medium: 5, small: 3, location: 'Freezer B', box: '2'
  }, reservations), [{ ...cooked, location: 'Freezer B', box: '2' }]);
  assert.deepEqual(reservations, snapshot);
});

test('partial move cannot relocate reserved portions without reallocation', () => {
  const reservations = [{ batchId: cooked.id, medium: 3, small: 2 }];
  assert.equal(transferCookedBatch([cooked], cookedRequest, reservations)[0].medium, 3);
  assert.throws(() => transferCookedBatch([cooked], { ...cookedRequest, medium: 3 }, reservations), /reserved/i);
  assert.throws(() => transferCookedBatch([cooked], { ...cookedRequest, small: 2 }, reservations), /reserved/i);
});

test('rejects invalid quantities, missing source and missing or colliding child IDs', () => {
  for (const changes of [
    { closed: -1 }, { opened: 0.5 }, { closed: 6 }, { closed: 0, opened: 0 },
    { batchId: 'missing' }, { childId: undefined }, { childId: stock.id }, { childId: stock.productId }
  ]) {
    assert.throws(() => transferStockBatch([stock], { ...request, ...changes }));
  }
  assert.throws(() => transferStockBatch([stock, { ...stock, id: 'stock-b' }], request));
  assert.throws(() => transferStockBatch([stock, stock], request));
});

test('rejects invalid or orphaned reservation allocations', () => {
  for (const reservations of [
    [{ batchId: cooked.id, medium: 6, small: 0 }],
    [{ batchId: cooked.id, medium: -1, small: 0 }],
    [{ batchId: 'missing', medium: 1, small: 0 }],
    [{ batchId: cooked.id, medium: 4, small: 0 }, { batchId: cooked.id, medium: 2, small: 0 }]
  ]) {
    assert.throws(() => transferCookedBatch([cooked], cookedRequest, reservations));
  }
});

test('requires explicit destination and rejects moving to the same storage position', () => {
  assert.throws(() => transferStockBatch([stock], { ...request, location: '' }));
  assert.throws(() => transferStockBatch([stock], { ...request, location: stock.location }));
  assert.throws(() => transferCookedBatch([cooked], { ...cookedRequest, box: 2 }));
  assert.throws(() => transferCookedBatch([cooked], { ...cookedRequest, location: cooked.location, box: cooked.box }));
  assert.equal(transferCookedBatch([cooked], { ...cookedRequest, location: cooked.location })[1].box, '2');
});

test('preserves unrelated batches and traces successive splits to their immediate parent', () => {
  const other = { ...stock, id: 'other', productId: 'beans' };
  const first = transferStockBatch([stock, other], request);
  const second = transferStockBatch(first, {
    batchId: 'stock-b', childId: 'stock-c', closed: 1, opened: 0, location: 'Shelf C'
  });
  assert.deepEqual(second[1], other);
  assert.equal(second[3].parentBatchId, 'stock-b');
  assert.equal(second[3].productId, stock.productId);
  assert.equal(second.filter(x => x.productId === stock.productId).reduce((n, x) => n + x.closed, 0), 5);
  assert.equal(second.filter(x => x.productId === stock.productId).reduce((n, x) => n + x.opened, 0), 2);
});
