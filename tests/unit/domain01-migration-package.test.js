import { test } from 'vitest';
import assert from 'node:assert/strict';
import { buildDomainMigrationPackage } from '../../scripts/domain-migration-package.mjs';

const householdId = '11111111-1111-4111-8111-111111111111';
const otherHousehold = '22222222-2222-4222-8222-222222222222';

function fixture() {
  const rows = [
    { kind: 'stock', data: { id: 17, name: 'Fictional rice', unit: 'Packungen', closed: 3, opened: 1 } },
    { kind: 'cat', data: { id: 'cat-a', name: 'Shelf A' } },
    { kind: 'meal', data: { id: 'soup', name: 'Fictional soup', portions: 3, small: 1, date: '2026-01-01', ingredients: [{ stockId: 17, name: 'Fictional rice', qty: 1 }], photoPath: 'fictional/photo.png', pdfPath: 'fictional/recipe.pdf' } }
  ].map((row, i) => ({ ...row, id: String(row.data.id), household_id: householdId, seq: i + 1 }));
  return {
    sourceVersion: 1, householdId, rows,
    archive: { household_id: householdId, data: { migrated: true, stock: [{ id: 'archived-only' }] } },
    source: {
      stock: [structuredClone(rows[0].data)], freezerMeals: [structuredClone(rows[2].data)],
      freezerLog: [], catalog: [], shopping: [], plan: [], purchases: [], cooks: [],
      categories: [structuredClone(rows[1].data)]
    }
  };
}

test('creates deterministic target rows and preserves the exact server snapshot', () => {
  const input = fixture();
  const before = structuredClone(input);
  const result = buildDomainMigrationPackage(input);
  assert.equal(result.ready, true);
  const { migration } = result;
  assert.equal(migration.householdId, householdId);
  assert.equal(migration.sourceVersion, 1);
  assert.equal(migration.targetVersion, 2);
  assert.deepEqual(migration.sourceSnapshot, before);
  assert.deepEqual(buildDomainMigrationPackage(input), result);
  assert.equal(migration.targetRows.length, 5);
  assert.deepEqual(migration.targetRows.map(row => row.kind).sort(), ['cat', 'cooked_batch', 'product', 'recipe', 'stock_batch']);
  const stock = migration.targetRows.find(row => row.kind === 'stock_batch').data;
  assert.deepEqual([stock.productId, stock.closed, stock.opened], ['17', 3, 1]);
  const cooked = migration.targetRows.find(row => row.kind === 'cooked_batch').data;
  assert.deepEqual([cooked.recipeId, cooked.medium, cooked.small], ['soup', 2, 1]);
  const recipe = migration.targetRows.find(row => row.kind === 'recipe').data;
  assert.equal(recipe.ingredients[0].productId, '17');
  assert.equal(recipe.photoPath, 'fictional/photo.png');
  assert.equal(recipe.pdfPath, 'fictional/recipe.pdf');
  assert.equal(migration.mappings.length, 2);
  assert.equal(migration.targetRows.some(row => row.id === 'archived-only'), false);
  assert.deepEqual(input, before);
  migration.sourceSnapshot.rows[0].data.closed = 99;
  migration.targetRows[0].data.id = 'changed';
  assert.deepEqual(input, before);
});

test('rejects source collections inconsistent with authoritative rows', () => {
  const input = fixture();
  input.source.stock[0].closed = 99;
  assert.throws(() => buildDomainMigrationPackage(input), /Source collections do not match/);
});

test('rejects a row from another household', () => {
  const input = fixture();
  input.rows[1].household_id = otherHousehold;
  assert.throws(() => buildDomainMigrationPackage(input), /Invalid source row/);
});

test('rejects duplicate or mismatched identities', () => {
  const input = fixture();
  input.rows.push(structuredClone(input.rows[0]));
  assert.throws(() => buildDomainMigrationPackage(input), /Duplicate source identifier/);
  const mismatch = fixture();
  mismatch.rows[0].id = 'wrong-id';
  assert.throws(() => buildDomainMigrationPackage(mismatch), /Invalid source row/);
});

test('rejects invalid versions and unsafe sequence numbers', () => {
  const input = fixture();
  assert.throws(() => buildDomainMigrationPackage({ ...input, sourceVersion: 2 }), /Invalid source snapshot/);
  input.rows[0].seq = Number.MAX_SAFE_INTEGER + 1;
  assert.throws(() => buildDomainMigrationPackage(input), /Invalid source row/);
});

test('rejects archive scope mismatches and unconfirmed historical imports', () => {
  const input = fixture();
  input.archive.household_id = otherHousehold;
  assert.throws(() => buildDomainMigrationPackage(input), /Invalid legacy archive/);
  const unconfirmed = fixture();
  delete unconfirmed.archive.data.migrated;
  assert.throws(() => buildDomainMigrationPackage(unconfirmed), /Invalid legacy archive/);
});

test('returns a blocked preflight without a writable package', () => {
  const input = fixture();
  input.rows[2].data.ingredients[0].stockId = 'missing';
  input.source.freezerMeals[0].ingredients[0].stockId = 'missing';
  const result = buildDomainMigrationPackage(input);
  assert.equal(result.ready, false);
  assert.equal(result.migration, null);
  assert.equal(result.issues[0].code, 'UNRESOLVED_REFERENCE');
});

test('rejects unknown kinds and unexpected collections instead of silently ignoring them', () => {
  const input = fixture();
  input.rows[1].kind = 'product';
  assert.throws(() => buildDomainMigrationPackage(input), /Invalid source row/);
  const extra = fixture();
  extra.source.recipes = [];
  assert.throws(() => buildDomainMigrationPackage(extra), /Source collections do not match/);
});
