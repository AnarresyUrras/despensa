import { test } from 'vitest';
import assert from 'node:assert/strict';
import { prepareDomainMigration } from '../../src/domain/domainMigration.js';

const legacy = () => ({
  stock: [
    { id: 17, name: 'Fictional rice', unit: 'Packungen', closed: 3, opened: 1, expiry: '2027-01-01', location: 'Shelf A' },
    { id: '18', name: 'Fictional rice', unit: 'Packungen', closed: 0, opened: 0, location: 'Shelf B', min: 2 }
  ],
  freezerMeals: [
    { id: 23, name: 'Fictional soup', portions: 3, small: 1, date: '2026-01-01', location: 'Freezer A', ingredients: [{ stockId: 17, name: 'Fictional rice', qty: 1 }], photoPath: 'fictional/recipe.png', pdfPath: 'fictional/recipe.pdf' },
    { id: 'empty-recipe', name: 'Fictional stew', portions: 0, date: '2026-02-01', box: 'B', ingredients: [{ stockId: '', name: 'Fictional spice', qty: 1 }] }
  ],
  plan: [{ id: 'plan:2027-01-01', mealId: 23, portions: 2, date: '2027-01-01', done: false }],
  cooks: [{ id: 'cook:1', mealId: 23, slot: 1, instanceId: 'fictional-instance' }],
  shopping: [
    { id: 'auto:17', stockId: 17, qty: 2, auto: true, done: false },
    { id: 'check:auto:17', checkedFor: 'auto:17', qty: 2, unit: 'Packungen', decisionToken: 'fictional-token' },
    { id: 'dismiss:auto:18', dismissalFor: 'auto:18', dismissedUntil: 1800000000000 }
  ],
  catalog: [{ id: 'catalog-1', name: 'Fictional rice' }],
  purchases: [{ id: 'purchase-1', productId: 'catalog-1', qty: 2 }],
  freezerLog: [{ id: 'log-1', name: 'Fictional soup', qty: 3 }],
  categories: []
});

test('creates a deterministic independent candidate without changing its source', () => {
  const source = legacy();
  const before = structuredClone(source);
  const result = prepareDomainMigration(source);
  assert.equal(result.ready, true);
  assert.deepEqual(result, prepareDomainMigration(source));
  assert.deepEqual(source, before);
  const { candidate, ledger } = result;
  assert.deepEqual(candidate.stock, []);
  assert.deepEqual(candidate.freezerMeals, []);
  assert.equal(candidate.products.length, 2);
  assert.equal(candidate.stockBatches.length, 1);
  assert.equal(candidate.stockBatches[0].productId, '17');
  assert.deepEqual([candidate.stockBatches[0].closed, candidate.stockBatches[0].opened], [3, 1]);
  assert.equal(candidate.recipes.length, 2);
  assert.equal(candidate.cookedBatches.length, 1);
  assert.deepEqual([candidate.cookedBatches[0].medium, candidate.cookedBatches[0].small], [2, 1]);
  assert.deepEqual(ledger.source, before);
  assert.equal(ledger.mappings.find(m => m.legacyId === '18').unallocatedMetadata.location, 'Shelf B');
  assert.equal(ledger.mappings.find(m => m.legacyId === 'empty-recipe').unallocatedMetadata.box, 'B');
  candidate.recipes[0].ingredients[0].qty = 99;
  assert.deepEqual(source, before);
  assert.deepEqual(ledger.source, before);
});

test('preserves attachment paths, catalog links and historical rows', () => {
  const source = legacy();
  source.plan.push({ id: 'plan:old', mealId: 'deleted-old-meal', done: true, portions: 2 });
  source.shopping.push({ id: 'bought:old', stockId: 'deleted-old-product', done: true });
  const { candidate, ready } = prepareDomainMigration(source);
  assert.equal(ready, true);
  assert.equal(candidate.recipes[0].photoPath, source.freezerMeals[0].photoPath);
  assert.equal(candidate.recipes[0].pdfPath, source.freezerMeals[0].pdfPath);
  assert.deepEqual(candidate.purchases, source.purchases);
  assert.deepEqual(candidate.freezerLog, source.freezerLog);
  assert.deepEqual(candidate.catalog, source.catalog);
  assert.deepEqual(candidate.plan[1], source.plan[1]);
  assert.deepEqual(candidate.shopping[3], source.shopping[3]);
});

test('maps active references and retains shopping decision identities', () => {
  const { candidate } = prepareDomainMigration(legacy());
  assert.deepEqual(candidate.recipes[0].ingredients, [{ productId: '17', name: 'Fictional rice', qty: 1 }]);
  assert.equal(candidate.recipes[1].ingredients[0].productId, null);
  assert.equal(candidate.cooks[0].recipeId, '23');
  assert.equal(Object.hasOwn(candidate.cooks[0], 'mealId'), false);
  assert.equal(candidate.plan[0].recipeId, '23');
  assert.deepEqual(candidate.plan[0].allocations, [{ batchId: candidate.cookedBatches[0].id, medium: 2, small: 0 }]);
  assert.equal(candidate.shopping[0].productId, '17');
  assert.equal(candidate.shopping[1].checkedFor, 'auto:17');
  assert.equal(candidate.shopping[1].decisionToken, 'fictional-token');
  assert.equal(candidate.shopping[2].dismissalFor, 'auto:18');
});

test('allocates legacy reservations in date order without double deduction', () => {
  const source = legacy();
  source.plan.unshift({ id: 'plan:2027-01-02', mealId: '23', portions: 1, date: '2027-01-02' });
  const { candidate, ready } = prepareDomainMigration(source);
  assert.equal(ready, true);
  assert.deepEqual(candidate.plan[0].allocations, [{ batchId: candidate.cookedBatches[0].id, medium: 0, small: 1 }]);
  assert.deepEqual(candidate.plan[1].allocations, [{ batchId: candidate.cookedBatches[0].id, medium: 2, small: 0 }]);
  assert.deepEqual([candidate.cookedBatches[0].medium, candidate.cookedBatches[0].small], [2, 1]);
});

test('blocks over-reserved and orphan active plans', () => {
  for (const change of [{ portions: 4 }, { mealId: 'missing' }]) {
    const source = legacy();
    Object.assign(source.plan[0], change);
    const result = prepareDomainMigration(source);
    assert.equal(result.ready, false);
    assert.equal(result.candidate, null);
    assert.equal(result.issues[0].collection, 'plan');
  }
});

test('blocks ambiguous implicit ingredient matches and dangling explicit references', () => {
  for (const ingredient of [{ name: 'Fictional rice', qty: 1 }, { stockId: 'missing', name: 'Fictional rice', qty: 1 }]) {
    const source = legacy();
    source.freezerMeals[0].ingredients = [ingredient];
    const result = prepareDomainMigration(source);
    assert.equal(result.ready, false);
    assert.equal(result.candidate, null);
    assert.equal(result.issues[0].collection, 'freezerMeals');
  }
});

test('resolves a unique implicit match using the existing name convention', () => {
  const source = legacy();
  source.stock[1].name = 'Different fictional rice';
  source.freezerMeals[0].ingredients = [{ name: ' FICTIONAL RICE ', qty: 1 }];
  assert.equal(prepareDomainMigration(source).candidate.recipes[0].ingredients[0].productId, '17');
});

test('blocks global normalized-ID and generated batch-ID collisions', () => {
  for (const id of ['17', 'stock-batch:legacy:17']) {
    const source = legacy();
    source.catalog[0].id = id;
    const result = prepareDomainMigration(source);
    assert.equal(result.ready, false);
    assert.equal(result.candidate, null);
    assert.equal(result.issues[0].code, 'ID_COLLISION');
  }
});

test('blocks mixed-version data and invalid quantities instead of clamping', () => {
  const mixed = { ...legacy(), products: [{ id: 'already-migrated' }] };
  const invalid = legacy();
  invalid.stock[0].closed = -1;
  for (const source of [mixed, invalid]) {
    const before = structuredClone(source);
    const result = prepareDomainMigration(source);
    assert.equal(result.ready, false);
    assert.equal(result.candidate, null);
    assert.deepEqual(source, before);
  }
});

test('reports a dangling active shopping decision while preserving historical tombstones', () => {
  const source = legacy();
  source.shopping[2].dismissalFor = 'auto:missing';
  source.shopping[2].id = 'dismiss:auto:missing';
  const result = prepareDomainMigration(source);
  assert.equal(result.ready, false);
  assert.equal(result.issues[0].collection, 'shopping');
  source.shopping[2].invalidated = true;
  assert.deepEqual(prepareDomainMigration(source).candidate.shopping[2], source.shopping[2]);
});
