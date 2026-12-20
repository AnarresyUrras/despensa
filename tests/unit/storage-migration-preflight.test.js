import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { KEY_BY_KIND } from '../../src/domain/householdData.js';
import {
  buildStorageMigrationReport, migrationRowKinds, parsePreflightExport
} from '../../scripts/storage-migration-preflight.mjs';

const householdId = 'c0d29fff-f51b-4bdf-bffe-20c4c58cd533';
const row = (kind, id, fields = {}) => ({ kind, id, data: { id, ...fields } });
const exportInput = (rows, overrides = {}) => ({
  schemaVersion: 3, householdId, rowCount: rows.length, rows, catalogReferenceIds: [],
  consumptionRules: [], restockEpisodeCount: 0, inventoryOperationCount: 0,
  archivePending: false, ...overrides
});
const location = row('cat', 'cat:schrank-1', { name: 'Schrank 1' });
const catalog = row('catalog', 'offer-1', {
  name: 'Fictional beans', ean: '0001234', packSize: 400, unit: 'g', defaultLocation: 'Schrank 1'
});
const stock = row('stock', 'stock-1', {
  name: 'Fictional beans', ean: '0001234', productId: 'offer-1', packSize: 400,
  packUnit: 'g', unit: 'Dosen', location: 'Schrank 1', closed: 3, opened: 1
});

describe('BUG-143: read-only migration preflight export', () => {
  test('covers exactly the legacy cloud row kinds', () => {
    expect(migrationRowKinds).toEqual(KEY_BY_KIND);
  });

  test('exports the planning fields required by the version-3 diagnostic', async () => {
    const sql = await readFile(new URL('../../supabase/operations/storage_migration_preflight_export.sql', import.meta.url), 'utf8');
    expect(sql).toContain("'schemaVersion', 3");
    expect(sql).toContain("WHEN 'cook' THEN ARRAY['id','mealId']");
    expect(sql).toContain("WHEN 'plan' THEN ARRAY['id','mealId','done']");
  });

  test('accepts a single Supabase SQL Editor JSON result, including a JSON-encoded cell', () => {
    const input = exportInput([location, catalog, stock]);
    expect(parsePreflightExport(JSON.stringify([{ preflight_input: input }]))).toEqual(input);
    expect(parsePreflightExport(JSON.stringify([{ preflight_input: JSON.stringify(input) }]))).toEqual(input);
  });

  test.each([
    { result: [] }, { result: [{ preflight_input: {} }, { preflight_input: {} }] }, { result: [{}] }
  ])(
    'rejects an empty, multi-household or malformed export: %j', ({ result }) => {
      expect(() => parsePreflightExport(JSON.stringify(result))).toThrow();
    }
  );

  test('does not silently repair invalid rows, unknown kinds, or incomplete exports', async () => {
    for (const input of [
      exportInput([location], { rowCount: 2 }),
      exportInput([location, row('future_kind', 'unknown')]),
      exportInput([location, row('stock', 's', { id: 'mismatched' })]),
      exportInput([location, { ...location }]),
      exportInput([location], { householdId: '' })
    ]) {
      await expect(buildStorageMigrationReport(input)).rejects.toThrow();
    }
  });

  test('reuses the normalization plan, counts dependencies and emits no identifying data', async () => {
    const data = exportInput([
      location, catalog, stock,
      row('meal', 'meal-secret', { recipeIngredients: [{ stockId: 'stock-1', catalogProductId: 'offer-1', productEan: '0001234' }] }),
      row('shopping', 'shopping-secret', { stockId: 'stock-1' }),
      row('purchase', 'purchase-secret', { productId: 'offer-1' }),
      row('log', 'log-secret')
    ], { consumptionRules: [{ stockId: 'stock-1', stockUnit: 'Dosen' }], inventoryOperationCount: 47 });
    const before = structuredClone(data);
    const report = await buildStorageMigrationReport(data);
    expect(report.planStatus).toBe('no-data-conflicts-detected');
    expect(report.counts).toMatchObject({ rows: 7, locations: 1, products: 1, stock: 1, catalog: 1 });
    expect(report.references).toMatchObject({
      recipeStock: { linked: 1, missing: 0 },
      recipeCatalog: { linked: 1, missing: 0 },
      shoppingStock: { linked: 1, missing: 0 },
      purchaseCatalog: { linked: 1, missing: 0 }
    });
    expect(report.serverDependencies).toMatchObject({ consumptionRules: 1, inventoryOperations: 47 });
    expect(report.safeToApply).toBe(false);
    expect(data).toEqual(before);
    for (const secret of [householdId, 'Fictional beans', '0001234', 'stock-1', 'offer-1', 'meal-secret', 'Schrank 1', 'Dosen']) {
      expect(JSON.stringify(report)).not.toContain(secret);
    }
  });

  test('reports mapping conflicts, active dangling references, and a pending archive without exposing private data', async () => {
    const data = exportInput([
      location, catalog,
      row('stock', 'stock-1', { ...stock.data, location: 'Missing location', packSize: 500 }),
      row('meal', 'meal-1', { recipeIngredients: [{ stockId: 'stock-1', catalogProductId: 'offer-1', productEan: 'different' }] }),
      row('shopping', 'shopping-1', { stockId: 'deleted-stock' })
    ], { archivePending: true, consumptionRules: [{ stockId: 'stock-1', stockUnit: 'Packungen' }] });
    const report = await buildStorageMigrationReport(data);
    expect(report.planStatus).toBe('review-required');
    expect(report.mappingIssues).toEqual(expect.arrayContaining([
      { kind: 'stock', field: 'locationId', reason: 'unknown-name', count: 1 },
      { kind: 'stock', field: 'productId', reason: 'conflicting-catalog-product', count: 1 }
    ]));
    expect(report.references).toMatchObject({ recipeProductConflict: 1, recipeBarcodeConflict: 1, shoppingStock: { missing: 1 } });
    expect(report.serverDependencies).toMatchObject({ consumptionUnitConflicts: 1, archivePending: true });
  });

  test('keeps historically deleted catalog references separate from active conflicts', async () => {
    const report = await buildStorageMigrationReport(exportInput([
      location, stock, catalog, row('purchase', 'purchase-1', { productId: 'deleted-offer' }),
      row('shopping', 'shopping-1', { stockId: 'deleted-stock', done: true })
    ]));
    expect(report.planStatus).toBe('no-data-conflicts-detected');
    expect(report.references.purchaseCatalog.missing).toBe(1);
    expect(report.references.completedShoppingStock.missing).toBe(1);
  });

  test('flags an empty cloud snapshot instead of treating it as initialized', async () => {
    const report = await buildStorageMigrationReport(exportInput([]));
    expect(report.planStatus).toBe('review-required');
    expect(report.serverDependencies.emptySnapshot).toBe(true);
  });
});

describe('BUG-143: audited seed catalogue preflight', () => {
  const seed = row('catalog', 'seed-1', { ...catalog.data, id: 'seed-1', ean: '', defaultLocation: 'Obsolete location' });

  test('reports excluded seeds separately without exposing their identities', async () => {
    const report = await buildStorageMigrationReport(exportInput([location, seed]));
    expect(report.planStatus).toBe('no-data-conflicts-detected');
    expect(report.counts).toMatchObject({ catalog: 1, catalogDiscardCandidates: 1, products: 0 });
    expect(report.safeToApply).toBe(false);
    expect(JSON.stringify(report)).not.toContain('seed-1');
  });

  test('reports a referenced seed as a blocking mapping issue', async () => {
    const report = await buildStorageMigrationReport(exportInput([location, seed], {
      catalogReferenceIds: ['seed-1'], inventoryOperationCount: 1
    }));
    expect(report.planStatus).toBe('review-required');
    expect(report.counts.catalogDiscardCandidates).toBe(0);
    expect(report.mappingIssues).toContainEqual({
      kind: 'catalog', field: 'productId', reason: 'referenced-seed-catalog', count: 1
    });
  });

  test.each([
    { schemaVersion: 1 }, { schemaVersion: 2 }, { catalogReferenceIds: undefined },
    { catalogReferenceIds: null }, { catalogReferenceIds: ['unknown'] },
    { catalogReferenceIds: ['seed-1', 'seed-1'] }
  ])('rejects unaudited or invalid export: %j', async fields => {
    await expect(buildStorageMigrationReport(exportInput([location, seed], fields))).rejects.toThrow();
  });
});

describe('BUG-143: independent review regression cases', () => {
  test('reports inconsistent location IDs and names', async () => {
    const report = await buildStorageMigrationReport(exportInput([
      location, row('cat', 'cat:schrank-2', { name: 'Schrank 2' }),
      catalog, row('stock', 'stock-1', { ...stock.data, locationId: 'cat:schrank-2' })
    ]));
    expect(report.planStatus).toBe('review-required');
    expect(report.mappingIssues).toContainEqual({
      kind: 'stock', field: 'locationId', reason: 'conflicting-location-reference', count: 1
    });
  });

  test('reports a duplicate EAN in catalogue-only products', async () => {
    const report = await buildStorageMigrationReport(exportInput([
      location, catalog, row('catalog', 'offer-2', { ...catalog.data, id: 'offer-2' })
    ]));
    expect(report.planStatus).toBe('review-required');
    expect(report.mappingIssues).toContainEqual({
      kind: 'product', field: 'ean', reason: 'duplicate-product-barcode', count: 2
    });
  });

  test.each([
    { stockId: undefined, catalogProductId: 'offer-1', productEan: 'different' },
    { stockId: 'stock-1', catalogProductId: 'offer-1', productEan: 'different' }
  ])('reports one recipe barcode conflict per ingredient: %j', async ingredient => {
    const report = await buildStorageMigrationReport(exportInput([
      location, catalog, stock,
      row('meal', 'meal-1', { recipeIngredients: [ingredient] })
    ]));
    expect(report.planStatus).toBe('review-required');
    expect(report.references.recipeBarcodeConflict).toBe(1);
  });

  test('detects missing and malformed active planning references and reports historical ones separately', async () => {
    const report = await buildStorageMigrationReport(exportInput([
      location, row('meal', 'meal-1'),
      row('cook', 'cook-1', { mealId: 'meal-1' }),
      row('cook', 'cook-2', { mealId: 'deleted-meal' }),
      row('cook', 'cook-3'),
      row('plan', 'plan-1', { mealId: 'meal-1', done: false }),
      row('plan', 'plan-2', { mealId: 'deleted-meal', done: false }),
      row('plan', 'plan-3', { mealId: null }),
      row('plan', 'plan-4', { mealId: 'deleted-meal', done: true })
    ]));
    expect(report.planStatus).toBe('review-required');
    expect(report.references).toMatchObject({
      cookingMeal: { linked: 1, missing: 2 },
      plannedMeal: { linked: 1, missing: 2 },
      completedPlannedMeal: { linked: 0, missing: 1 }
    });
    expect(JSON.stringify(report)).not.toContain('deleted-meal');
  });

  test('does not treat a deleted historical completed meal as a current scheduling conflict', async () => {
    const report = await buildStorageMigrationReport(exportInput([
      location, row('plan', 'plan-4', { mealId: 'deleted-meal', done: true })
    ]));
    expect(report.planStatus).toBe('no-data-conflicts-detected');
    expect(report.references.completedPlannedMeal).toEqual({ linked: 0, missing: 1 });
  });
});
