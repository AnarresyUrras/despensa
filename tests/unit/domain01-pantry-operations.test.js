import { test } from 'vitest';
import assert from 'node:assert/strict';
import { applyStockBatchOperation } from '../../src/domain/stockBatchOperations.js';

const source = () => ({ products: [{ id: 'rice', name: 'Rice', unit: 'Packungen', min: 2 }], stockBatches: [
  { id: 'early', productId: 'rice', closed: 3, opened: 1, expiry: '2027-01-01', location: 'A', notes: '' },
  { id: 'late', productId: 'rice', closed: 4, opened: 0, expiry: '2027-02-01', location: 'B', notes: '' },
  { id: 'expired', productId: 'rice', closed: 8, opened: 0, expiry: '2020-01-01', location: 'A', notes: '' }
], freezerLog: [] });
const base = { productId: 'rice', operationId: 'op1', asOf: '2026-12-11', timestamp: '2026-12-11T12:00:00.000Z', actorName: 'Test' };
const apply = (data, input) => applyStockBatchOperation(data, { ...base, ...input });
const batch = (data, id) => data.stockBatches.find(item => item.id === id);

test('receiving another purchase creates an independent batch', () => {
  const before = source();
  const { data } = apply(before, { action: 'receive', closed: 2, opened: 0, unit: 'Packungen', expiry: '2027-03-01', location: 'C' });
  assert.deepEqual(data.stockBatches.slice(0, 3), before.stockBatches);
  assert.equal(batch(data, 'stock-batch:op1').closed, 2);
  assert.equal(data.freezerLog[0].batchId, 'stock-batch:op1');
  assert.equal(before.freezerLog.length, 0);
});
test('opening preserves total and selects earliest eligible batch', () => {
  const { data } = apply(source(), { action: 'open', quantity: 2 });
  assert.equal(batch(data, 'early').closed, 1);
  assert.equal(batch(data, 'early').opened, 3);
  assert.equal(batch(data, 'expired').closed, 8);
});
test('consumption spans FEFO batches and records each movement', () => {
  const { data } = apply(source(), { action: 'consume', quantity: 5, which: 'closed' });
  assert.equal(batch(data, 'early').closed, 0);
  assert.equal(batch(data, 'late').closed, 2);
  assert.deepEqual(data.freezerLog.map(log => log.qty), [3, 2]);
});
test('insufficient eligible stock leaves the original state unchanged', () => {
  const before = source();
  const original = structuredClone(before);
  assert.throws(() => apply(before, { action: 'consume', quantity: 8, which: 'closed' }), /Insufficient/);
  assert.deepEqual(before, original);
});
test('explicit selection never substitutes another batch', () => {
  const { data } = apply(source(), { action: 'consume', batchId: 'late', quantity: 1, which: 'closed' });
  assert.equal(batch(data, 'early').closed, 3);
  assert.equal(batch(data, 'late').closed, 3);
  assert.throws(() => apply(source(), { action: 'consume', batchId: 'expired', quantity: 1, which: 'closed' }));
});
test('partial transfer inherits expiry and keeps parent identity', () => {
  const { data } = apply(source(), { action: 'move', batchId: 'early', expected: batch(source(), 'early'), closed: 1, opened: 1, location: 'C' });
  assert.equal(batch(data, 'early').closed, 2);
  assert.equal(batch(data, 'stock-batch:op1').parentBatchId, 'early');
  assert.equal(batch(data, 'stock-batch:op1').expiry, '2027-01-01');
  assert.equal(batch(data, 'stock-batch:op1').location, 'C');
});
test('whole transfer retains identity and quantities', () => {
  const { data } = apply(source(), { action: 'move', batchId: 'early', expected: batch(source(), 'early'), closed: 3, opened: 1, location: 'C' });
  assert.equal(data.stockBatches.length, 3);
  assert.equal(batch(data, 'early').location, 'C');
});
test('rejects invalid quantities, units, identities and mixed legacy states', () => {
  assert.throws(() => apply(source(), { action: 'open', quantity: 0 }));
  assert.throws(() => apply(source(), { action: 'receive', closed: 2, opened: 0, unit: 'Dosen' }));
  assert.throws(() => apply(source(), { action: 'move', batchId: 'early', expected: batch(source(), 'early'), closed: 4, opened: 0, location: 'C' }));
  assert.throws(() => apply({ ...source(), stock: [{ id: 'legacy' }] }, { action: 'open', quantity: 1 }));
  assert.throws(() => apply({ ...source(), recipes: [{ id: 'early' }] }, { action: 'open', quantity: 1 }));
});
test('reusing an operation identity cannot append a second movement', () => {
  const { data } = apply(source(), { action: 'open', quantity: 1 });
  assert.throws(() => apply(data, { action: 'open', quantity: 1 }), /identity/);
});


test('rejects a stale explicit transfer and quantity overflow', () => {
  assert.throws(() => apply(source(), { action: 'move', batchId: 'early', expected: { ...batch(source(), 'early'), closed: 2 }, closed: 1, opened: 0, location: 'C' }), /changed/);
  assert.throws(() => apply(source(), { action: 'receive', closed: Number.MAX_SAFE_INTEGER, opened: 0, unit: 'Packungen' }), /quantity/);
});
