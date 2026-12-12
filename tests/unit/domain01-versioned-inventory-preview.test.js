import { test } from 'vitest';
import assert from 'node:assert/strict';
import { buildVersionedInventoryPreview } from '../../src/features/household/versionedInventoryPreview.js';
const row = (kind, data) => ({ kind, id: data.id, data });
const day = '2026-12-11';
const fixture = () => ({ domainVersion: 2, rows: [
  row('product', { id: 'p', name: 'Beans', unit: 'Dosen', min: 2 }),
  row('stock_batch', { id: 'old', productId: 'p', closed: 3, opened: 0, expiry: '2026-12-01', location: 'A' }),
  row('stock_batch', { id: 'fresh', productId: 'p', closed: 1, opened: 0, expiry: day, location: 'B' }),
  row('recipe', { id: 'r', name: 'Stew', ingredients: [{ productId: 'p', qty: 2 }], pdfPath: 'file.pdf' }),
  row('recipe', { id: 'empty', name: 'Soup', ingredients: [] }),
  row('cooked_batch', { id: 'b1', recipeId: 'r', medium: 2, small: 1, preparedOn: '2026-12-01' }),
  row('cooked_batch', { id: 'b2', recipeId: 'r', medium: 3, small: 2, preparedOn: day }),
  row('plan', { id: 'plan:1', recipeId: 'r', portions: 2, done: false, allocations: [{ batchId: 'b1', medium: 1, small: 1 }] }),
  row('cook', { id: 'cook:1', recipeId: 'r' }),
  row('purchase', { id: 'purchase:1', totalCents: 499 }),
  row('catalog', { id: 'catalog:1', name: 'Beans' })
] });
const read = snapshot => buildVersionedInventoryPreview(snapshot, day, 0);
test('preview keeps independent batches and physical versus reserved totals', () => {
  const model = read(fixture());
  assert.deepEqual(model.recipes[0].batches.map(b => b.id), ['b1', 'b2']);
  assert.deepEqual(model.recipes[0].reserved, { medium: 1, small: 1 });
  assert.equal(model.totals.portions, 8);
  assert.equal(model.totals.availablePortions, 6);
  assert.equal(model.recipes[1].total, 0);
  assert.equal(model.recipes[0].recipe.pdfPath, 'file.pdf');
});
test('preview derives shopping from nonexpired batches and scheduled cooking', () => {
  const model = read(fixture());
  assert.equal(model.products[0].total, 4);
  assert.equal(model.products[0].usable, 1);
  assert.equal(model.shopping[0].qty, 3);
  assert.equal(model.plans.length, 1);
  assert.equal(model.purchases[0].totalCents, 499);
  assert.equal(model.catalog.length, 1);
});
test('preview rejects mixed models and orphan references instead of displaying invented stock', () => {
  const invalid = fixture();
  invalid.rows.push(row('stock', { id: 'legacy' }));
  assert.throws(() => read(invalid));
  const orphan = fixture();
  orphan.rows.find(r => r.id === 'cook:1').data.recipeId = 'unknown';
  assert.throws(() => read(orphan));
});
test('preview does not mutate or alias authoritative records', () => {
  const original = fixture();
  const before = structuredClone(original);
  const model = read(original);
  model.recipes[0].recipe.name = 'Changed';
  model.plans[0].allocations[0].medium = 5;
  model.catalog[0].name = 'Changed';
  assert.deepEqual(original, before);
});
test('a confirmed empty snapshot is different from an unavailable snapshot', () => {
  assert.deepEqual(read({ domainVersion: 2, rows: [] }).shopping, []);
  assert.throws(() => read(null));
});
