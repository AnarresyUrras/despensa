import { test } from 'vitest';
import assert from 'node:assert/strict';
import { buildInventoryReadModel } from '../../src/domain/inventoryReadModel.js';

const row = (kind, data) => ({ id: data.id, kind, data });
const snapshot = () => ({ domainVersion: 2, rows: [
  row('product', { id: 'p', name: 'Beans', unit: 'Dosen', min: 6 }),
  row('product', { id: 'empty-p', name: 'Rice', unit: 'Packungen', min: 1 }),
  row('stock_batch', { id: 's1', productId: 'p', closed: 2, opened: 1, expiry: '2026-12-10', location: 'A' }),
  row('stock_batch', { id: 's2', productId: 'p', closed: 1, opened: 0, expiry: null, location: 'B' }),
  row('recipe', { id: 'r', name: 'Soup', photoPath: 'photo', pdfPath: 'pdf' }),
  row('recipe', { id: 'empty-r', name: 'Stew' }),
  row('cooked_batch', { id: 'b2', recipeId: 'r', medium: 3, small: 2, preparedOn: '2026-12-11', location: 'B', box: '2' }),
  row('cooked_batch', { id: 'b1', recipeId: 'r', medium: 2, small: 1, preparedOn: '2026-12-01', location: 'A', box: '1' }),
  row('plan', { id: 'plan:1', recipeId: 'r', portions: 2, done: false, allocations: [{ batchId: 'b1', medium: 1, small: 1 }] }),
  row('plan', { id: 'plan:old', mealId: 'deleted', portions: 4, done: true }),
  row('log', { id: 'old-log', batchId: 'deleted' })
] });
const read = (s = snapshot()) => buildInventoryReadModel(s, '2026-12-11');

test('groups stock by product without merging physical batches or hiding expired stock', () => {
  const { products, totals } = read();
  assert.deepEqual(products[0].batches.map(b => [b.id, b.location, b.expiry]), [
    ['s1', 'A', '2026-12-10'], ['s2', 'B', null]
  ]);
  assert.equal(products[0].total, 4);
  assert.equal(products[0].usable, 1);
  assert.equal(products[0].expired, 3);
  assert.equal(totals.stockUnits, 4);
  assert.equal(totals.usableStockUnits, 1);
});
test('retains products and recipes without batches', () => {
  const { products, recipes } = read();
  assert.equal(products[1].total, 0);
  assert.deepEqual(products[1].batches, []);
  assert.equal(recipes[1].total, 0);
  assert.deepEqual(recipes[1].batches, []);
});
test('preserves independent cooking dates, locations and attachments', () => {
  const { recipes } = read();
  assert.equal(recipes[0].recipe.photoPath, 'photo');
  assert.equal(recipes[0].recipe.pdfPath, 'pdf');
  assert.deepEqual(recipes[0].batches.map(b => [b.id, b.preparedOn, b.box]), [
    ['b1', '2026-12-01', '1'], ['b2', '2026-12-11', '2']
  ]);
  assert.equal(recipes[0].total, 8);
});
test('distinguishes physical, reserved and available portions by batch and size', () => {
  const { recipes, totals } = read();
  assert.deepEqual(recipes[0].batches[0].reserved, { medium: 1, small: 1 });
  assert.deepEqual(recipes[0].batches[0].available, { medium: 1, small: 0 });
  assert.deepEqual(recipes[0].available, { medium: 4, small: 2 });
  assert.equal(totals.portions, 8);
  assert.equal(totals.availablePortions, 6);
});
test('accumulates multiple reservations and rejects overbooking', () => {
  const s = snapshot();
  s.rows.push(row('plan', { id: 'plan:2', recipeId: 'r', done: false, portions: 1, allocations: [{ batchId: 'b1', medium: 1, small: 0 }] }));
  assert.equal(read(s).recipes[0].batches[0].available.medium, 0);
  s.rows.at(-1).data.allocations[0].medium = 2;
  s.rows.at(-1).data.portions = 2;
  assert.throws(() => read(s), /Reserved portions/);
});
test('rejects orphan batches and cross-recipe allocations', () => {
  const s = snapshot();
  s.rows.find(r => r.id === 's1').data.productId = 'unknown';
  assert.throws(() => read(s), /Unknown product/);
  const t = snapshot();
  t.rows.find(r => r.id === 'plan:1').data.recipeId = 'empty-r';
  assert.throws(() => read(t), /Invalid reservation batch/);
});
test('rejects reservation totals inconsistent with the plan', () => {
  const s = snapshot();
  s.rows.find(r => r.id === 'plan:1').data.portions = 3;
  assert.throws(() => read(s), /Reservation total/);
});
test('rejects duplicate identities, mixed legacy data and invalid quantities', () => {
  const s = snapshot();
  s.rows.push(s.rows[0]);
  assert.throws(() => read(s), /Duplicate/);
  const t = snapshot();
  t.rows.push(row('meal', { id: 'old' }));
  assert.throws(() => read(t), /Unsupported/);
  const u = snapshot();
  u.rows.find(r => r.id === 'b1').data.medium = -1;
  assert.throws(() => read(u), /Invalid quantity/);
});
test('does not mutate the source or alias nested record data', () => {
  const s = snapshot();
  const before = structuredClone(s);
  const model = read(s);
  model.recipes[0].recipe.name = 'Changed';
  model.products[0].batches[0].location = 'Changed';
  assert.deepEqual(s, before);
});
test('accepts empty v2 snapshots but rejects an unverified version or date', () => {
  assert.deepEqual(read({ domainVersion: 2, rows: [] }), {
    products: [], recipes: [], totals: { stockUnits: 0, usableStockUnits: 0, portions: 0, availablePortions: 0 }
  });
  assert.throws(() => read({ domainVersion: 1, rows: [] }), /version 2/);
  assert.throws(() => buildInventoryReadModel(snapshot(), '2026-02-30'), /Invalid calendar date/);
});
