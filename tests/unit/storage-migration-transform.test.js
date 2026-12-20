import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { planStorageTransformation } from '../../scripts/storage-migration-transform.mjs';
import { fromNormalizedRows } from '../../src/domain/normalizedHousehold.js';
import { selectHouseholdTotals } from '../../src/domain/householdSelectors.js';

const householdId = 'c0d29fff-f51b-4bdf-bffe-20c4c58cd533';
const row = (kind, id, fields = {}) => ({ household_id: householdId, kind, id, data: { id, ...fields } });
const location = row('cat', 'cat:schrank-1', { name: 'Schrank 1' });
const stock = row('stock', 'stock-1', {
  name: 'Fictional beans', ean: '0001234', productId: 'offer-1',
  packSize: 400, packUnit: 'g', unit: 'Dosen', location: 'Schrank 1',
  closed: 3, opened: 1, openedRemaining: 150, remainingEstimated: true,
  min: 2, expiry: '2030-01-02', notes: 'Keep for the weekend'
});
const catalog = row('catalog', 'offer-1', {
  name: 'Fictional beans', ean: '0001234', packSize: 400, unit: 'g',
  defaultLocation: 'Schrank 1', priceHistory: [{ price: 2 }], receiptAliases: ['FICTIONAL']
});
const seed = row('catalog', 'seed-1', { name: 'Mock', defaultLocation: 'Obsolete', packSize: 400, unit: 'g' });
const input = (rows, overrides = {}) => ({
  schemaVersion: 4, householdId, rowCount: rows.length, rows, catalogReferenceIds: [],
  consumptionRules: [], restockEpisodeCount: 0, inventoryOperationCount: 0,
  archivePending: false, ...overrides
});
const replace = (record, fields) => ({ ...record, data: { ...record.data, ...fields } });
const outputRow = (plan, id) => plan.rows.find(record => record.id === id);

describe('BUG-143 complete row transformation (no writes)', () => {
  test('preserves frozen ingredient classification and keeps its portions out of v2 meal totals', async () => {
    const peas = row('meal', 'peas', { name: 'Frozen peas', location: 'Freezer A', portions: 4, small: 2, freezerItemType: 'ingredient' });
    const dinner = row('meal', 'dinner', { name: 'Dinners', location: 'Freezer A', portions: 20, small: 0 });
    const plan = await planStorageTransformation(input([peas, dinner]));
    expect(plan.status).toBe('planned');
    expect(outputRow(plan, peas.id).data).toEqual(peas.data);
    expect(outputRow(plan, dinner.id).data).toEqual(dinner.data);
    const normalized = fromNormalizedRows(plan.rows, householdId);
    expect(normalized.freezerMeals.find(item => item.id === peas.id)).toMatchObject({ freezerItemType: 'ingredient', portions: 4, small: 2 });
    expect(selectHouseholdTotals(normalized).totalPortions).toBe(20);
  });

  test('retains the independent freezer box reference and physical stock during v2 conversion', async () => {
    const box = 'freezer-box:fixtures';
    const layout = row('freezer_layout', 'freezer-layout:fixtures', { name: 'Fixture freezer',
      levels: 1, rows: 1, columns: 1, compartments: [{ id: box, name: 'Box 1', level: 0, row: 0, column: 0 }] });
    const frozen = replace(stock, { productId: undefined, location: 'Gefrierschrank', freezerBoxId: box });
    const plan = await planStorageTransformation(input([location, frozen, layout]));
    expect(plan.status).toBe('planned');
    const normalized = fromNormalizedRows(plan.rows, householdId);
    expect(normalized.stock[0]).toMatchObject({ id: frozen.id, freezerBoxId: box, closed: 3, opened: 1, openedRemaining: 150 });
    const storage = normalized.locations.find(item => item.id === normalized.stock[0].locationId);
    expect(storage).toMatchObject({ type: 'custom', customName: 'Gefrierschrank' });
    expect(normalized.freezerLayouts[0]).toEqual(layout.data);
    expect(selectHouseholdTotals(normalized).totalPortions).toBe(0);
  });

  test('normalizes stock master fields while retaining stock identity and exact quantities', async () => {
    const source = input([location, stock, catalog, seed]);
    const before = structuredClone(source);
    const plan = await planStorageTransformation(source);
    expect(plan.status).toBe('planned');
    expect(plan.safeToApply).toBe(false);
    const product = plan.rows.find(record => record.kind === 'product').data;
    const loc = plan.rows.find(record => record.kind === 'location').data;
    expect(product).toMatchObject({
      id: expect.stringMatching(/^product-/), name: 'Fictional beans', ean: '0001234',
      categoryId: null, defaultLocationId: loc.id, stockUnit: 'cans', packSize: 400, packUnit: 'g'
    });
    expect(loc.id).toMatch(/^loc-/);
    expect(outputRow(plan, 'stock-1').data).toEqual({
      id: 'stock-1', productId: product.id, locationId: loc.id, closed: 3, opened: 1,
      openedRemaining: 150, remainingEstimated: true, min: 2, expiry: '2030-01-02',
      notes: 'Keep for the weekend'
    });
    expect(plan.rows.some(record => ['cat', 'catalog'].includes(record.kind))).toBe(false);
    expect(plan.retiredCatalogRows).toEqual([catalog]);
    expect(plan.discardedSeedIds).toEqual(['seed-1']);
    expect(plan.rows.every(record => record.household_id === householdId)).toBe(true);
    expect(source).toEqual(before);
    expect(plan.mappings.catalog).toEqual([{ id: 'offer-1', productId: product.id }]);
    expect(plan.changes.updateIds).toContain('stock-1');
    expect(plan.changes.deleteIds).toEqual(['cat:schrank-1', 'offer-1', 'seed-1']);
  });

  test('keeps independent stock placements and zero stock without inventing master defaults or usage', async () => {
    const secondLocation = row('cat', 'custom-loc', { name: 'Top shelf' });
    const first = replace(stock, { productId: undefined, closed: 0, opened: 0, openedRemaining: null, remainingEstimated: false });
    const second = row('stock', 'stock-2', { ...first.data, id: 'stock-2', location: 'Top shelf' });
    const plan = await planStorageTransformation(input([second, secondLocation, first, location]));
    expect(plan.status).toBe('planned');
    const product = plan.rows.find(record => record.kind === 'product').data;
    expect(plan.rows.filter(record => record.kind === 'product')).toHaveLength(1);
    expect(product.defaultLocationId).toBeNull();
    expect(product.usage).toBeUndefined();
    expect(outputRow(plan, 'stock-1').data.productId).toBe(product.id);
    expect(outputRow(plan, 'stock-2').data.productId).toBe(product.id);
    expect(outputRow(plan, 'stock-1').data.locationId).not.toBe(outputRow(plan, 'stock-2').data.locationId);
    expect(outputRow(plan, 'stock-1').data.closed).toBe(0);
  });

  test('remaps both recipe reference lists, furniture and open shopping without touching historical records', async () => {
    const layout = row('kitchen_layout', 'layout', { walls: [{ id: 'wall', length: 240, furniture: [
      { id: 'cabinet', locationId: location.id, x: 45, width: 90, name: 'Our cabinet' },
      { id: 'other', locationId: null, x: 10 }
    ] }] });
    const meal = row('meal', 'meal', { location: 'Freezer A', portions: 3, recipeText: 'Keep instructions',
      ingredients: [{ stockId: stock.id, name: 'Beans', qty: 1 }],
      recipeIngredients: [{ stockId: stock.id, catalogProductId: catalog.id, productEan: '0001234', reuseMapping: true, qty: 150, unit: 'g' }] });
    const shop = row('shopping', 'auto:stock-1', { stockId: stock.id, auto: true, qty: 2, done: false });
    const historical = [
      row('shopping', 'bought:1', { stockId: 'deleted-stock', done: true, qty: 1 }),
      row('shopping', 'check:auto:stock-1', { checkedFor: shop.id, qty: 2, unit: 'Dosen' }),
      row('shopping', 'physical-manual:beans', { name: 'Beans', qty: 150, unit: 'g', done: false }),
      row('purchase', 'purchase', { productId: catalog.id, paid: 1.99, qty: 1, receiptFingerprint: 'receipt-1' }),
      row('log', 'log', { name: 'Old name', location: 'Schrank 1', qty: 2 }),
      row('plan', 'plan', { mealId: meal.id, date: '2030-01-02' }),
      row('cook', 'cook', { mealId: meal.id, slot: 1 }),
      row('freezer_layout', 'freezer', { name: 'Freezer A', compartments: [{ id: 'compartment', capacity: 4 }] })
    ];
    const plan = await planStorageTransformation(input([location, stock, catalog, layout, meal, shop, ...historical]));
    expect(plan.status).toBe('planned');
    const productId = outputRow(plan, stock.id).data.productId;
    expect(outputRow(plan, meal.id).data).toEqual({
      ...meal.data,
      ingredients: [{ ...meal.data.ingredients[0], productId }],
      recipeIngredients: [{ stockId: stock.id, productId, productEan: '0001234', reuseMapping: true, qty: 150, unit: 'g' }]
    });
    expect(outputRow(plan, layout.id).data.walls[0]).toEqual({
      ...layout.data.walls[0], furniture: [
        { ...layout.data.walls[0].furniture[0], locationId: outputRow(plan, stock.id).data.locationId },
        layout.data.walls[0].furniture[1]
      ]
    });
    expect(outputRow(plan, shop.id).data).toEqual({ ...shop.data, productId });
    for (const original of historical) expect(outputRow(plan, original.id)).toEqual(original);
  });

  test('preserves split portions and legacy freezer locations', async () => {
    const box = 'freezer-box:fictional';
    const layout = row('freezer_layout', 'freezer', { compartments: [{ id: box }] });
    const meal = row('meal', 'split-meal', {
      portions: 5, small: 1, location: 'Freezer A', box,
      portionLocations: [
        { location: 'Freezer A', box, medium: 2, small: 1 },
        { location: 'Legacy freezer', box: '', medium: 2, small: 0 }
      ]
    });
    const result = await planStorageTransformation(input([layout, meal]));
    expect(result.status).toBe('planned');
    expect(outputRow(result, meal.id)).toEqual(meal);
    for (const [rows, reason] of [
      [[meal], 'unknown-freezer-compartment'],
      [[layout, replace(meal, { portions: 6 })], 'invalid-meal-portions']
    ]) {
      const blocked = await planStorageTransformation(input(rows));
      expect(blocked.status).toBe('review-required');
      expect(blocked.issues).toContainEqual({ kind: 'meal', id: meal.id, reason });
      expect(blocked.rows).toBeUndefined();
    }
  });

  test('plans historical expense headers without inventing purchase lines or merging equal amounts', async () => {
    const first = row('purchase', 'expense-1', {
      name: 'Groceries', shop: 'Test store', date: '2026-12-01',
      qty: 1, price: 63.52, usual: 0, saving: 0
    });
    const second = row('purchase', 'expense-2', { ...first.data, id: 'expense-2' });
    const result = await planStorageTransformation(input([first, second]), { expenseCurrency: 'EUR' });
    expect(result.status).toBe('planned');
    expect(result.expenseHeaders).toEqual([first, second].map(record => ({
      id: record.id, date: record.data.date, store: record.data.shop,
      description: record.data.name, currency: 'EUR', totalCents: 6352, lines: []
    })));
    expect(result.expenseHeaders.reduce((sum, expense) => sum + expense.totalCents, 0)).toBe(12704);
    expect(result.retailerPlan.retailers).toEqual([{
      id: expect.stringMatching(/^retailer-/), name: 'Test store', aliases: ['Test store']
    }]);
    const retailerId = result.retailerPlan.retailers[0].id;
    expect(result.retailerPlan.expenseHeaders).toEqual(
      result.expenseHeaders.map(expense => ({ ...expense, retailerId }))
    );
    expect(result.retailerPlan.expenseHeaders.reduce((sum, expense) => sum + expense.totalCents, 0)).toBe(12704);
    expect(result.rows.some(record => record.kind === 'retailer')).toBe(false);
    expect(await planStorageTransformation(input([second, first]), { expenseCurrency: 'EUR' })).toEqual(result);
    expect(outputRow(result, first.id)).toEqual(first);
    expect(outputRow(result, second.id)).toEqual(second);
    const blocked = await planStorageTransformation(input([replace(first, { price: 1.001 })]), { expenseCurrency: 'EUR' });
    expect(blocked.status).toBe('review-required');
    expect(blocked.issues).toContainEqual({ kind: 'purchase', id: first.id, reason: 'unsupported-legacy-expense' });
    expect(blocked.rows).toBeUndefined();
  });

  test('includes converted expenses and household retailers in explicit cutover rows', async () => {
    const first = row('purchase', 'expense-1', {
      name: 'Groceries', shop: 'Rewe', date: '2026-12-01',
      qty: 1, price: 63.52, usual: 0, saving: 0
    });
    const second = row('purchase', 'expense-2', { ...first.data, id: 'expense-2', shop: ' REWE ' });
    const generic = row('purchase', 'expense-3', { ...first.data, id: 'expense-3', shop: 'Andere', price: 0.01 });
    const source = input([first, second, generic]);
    const options = { expenseCurrency: 'EUR', persistExpenses: true };
    const result = await planStorageTransformation(source, options);
    expect(result.status).toBe('planned');
    expect(result.safeToApply).toBe(false);
    const retailers = result.rows.filter(record => record.kind === 'retailer');
    expect(retailers).toHaveLength(1);
    expect(retailers[0].household_id).toBe(first.household_id);
    expect(retailers[0].data.aliases).toEqual([' REWE ', 'Rewe']);
    expect(result.changes.insertIds).toContain(retailers[0].id);
    expect(result.changes.updateIds).toEqual(['expense-1', 'expense-2', 'expense-3']);
    expect(result.changes.deleteIds).toEqual([]);
    expect(outputRow(result, first.id).data).toEqual({
      id: first.id, date: first.data.date, store: 'Rewe', description: 'Groceries',
      currency: 'EUR', totalCents: 6352, lines: [], retailerId: retailers[0].id
    });
    expect(outputRow(result, second.id).data).toMatchObject({ store: ' REWE ', retailerId: retailers[0].id, totalCents: 6352 });
    expect(outputRow(result, generic.id).data).toMatchObject({ retailerId: null, totalCents: 1 });
    expect(result.rows.filter(record => record.kind === 'purchase')
      .reduce((sum, record) => sum + record.data.totalCents, 0)).toBe(12705);
    expect(source.rows).toEqual([first, second, generic]);
    expect(await planStorageTransformation(input([generic, second, first]), options)).toEqual(result);
    for (const invalid of [{ persistExpenses: true }, { ...options, expenseCurrency: 'USD' }]) {
      const blocked = await planStorageTransformation(source, invalid);
      expect(blocked.status).toBe('review-required');
      expect(blocked.rows).toBeUndefined();
    }
  });

  test('preserves the historical receipt identifier without inventing line evidence', async () => {
    const source = row('purchase', 'historic-receipt', {
      name: 'Kassenbon', shop: 'REWE', date: '2026-12-19', qty: 1,
      price: 6.95, usual: 0, saving: 0, receiptFingerprint: 'historical-receipt-id'
    });
    const options = { expenseCurrency: 'EUR', persistExpenses: true };
    const plan = await planStorageTransformation(input([source]), options);
    expect(plan.status).toBe('planned');
    expect(outputRow(plan, source.id).data).toMatchObject({
      totalCents: 695, currency: 'EUR', lines: [], receiptFingerprint: source.data.receiptFingerprint
    });
    for (const receiptFingerprint of [null, 123, '', '  ']) {
      const bad = await planStorageTransformation(input([replace(source, { receiptFingerprint })]), options);
      expect(bad.status).toBe('review-required');
    }
  });

  test('proposes only the stock counting unit change for existing pet rules', async () => {
    const plan = await planStorageTransformation(input([location, stock, catalog], {
      consumptionRules: [{ stockId: stock.id, stockUnit: 'Dosen' }],
      restockEpisodeCount: 3, inventoryOperationCount: 10
    }));
    expect(plan.status).toBe('planned');
    expect(plan.consumptionRuleUpdates).toEqual([{ stockId: stock.id, fromStockUnit: 'Dosen', toStockUnit: 'cans' }]);
    expect(plan.changes.deleteIds).not.toContain(stock.id);
  });

  test('normalizes legacy numeric strings and keeps a canonical remaining amount when converting package size', async () => {
    const legacy = replace(stock, { productId: null, packSize: '0,4', packUnit: 'kg', closed: '3', opened: '1', min: '2', openedRemaining: '150' });
    const plan = await planStorageTransformation(input([location, legacy]));
    expect(plan.status).toBe('planned');
    expect(plan.rows.find(record => record.kind === 'product').data).toMatchObject({ packSize: 400, packUnit: 'g' });
    expect(outputRow(plan, stock.id).data).toMatchObject({ closed: 3, opened: 1, min: 2, openedRemaining: 150 });
  });

  test.each([
    { closed: -1 }, { opened: 1.5 }, { openedRemaining: 500 },
    { openedRemaining: 'invalid' }, { opened: 0, openedRemaining: 10 },
    { min: -2 }, { remainingEstimated: 'true' }, { closed: null }, { closed: undefined },
    { unknownFutureField: 'do not discard me' }, { opened: 0, openedRemaining: -1 },
    { packSize: null, packUnit: null, openedRemaining: 100 }
  ])('blocks invalid inventory rather than correcting or dropping it: %j', async fields => {
    const result = await planStorageTransformation(input([location, replace(stock, { productId: null, ...fields })]));
    expect(result.status).toBe('review-required');
    expect(result.rows).toBeUndefined();
    expect(result.changes).toBeUndefined();
  });

  test.each([
    { archivePending: true },
    { catalogReferenceIds: ['seed-1'] },
    { consumptionRules: [{ stockId: stock.id, stockUnit: 'Packungen' }] }
  ])('does not return partial migration changes when preflight is blocked: %j', async fields => {
    const result = await planStorageTransformation(input([location, stock, catalog, seed], fields));
    expect(result.status).toBe('review-required');
    expect(result.rows).toBeUndefined();
  });

  test('requires a complete scoped export and rejects foreign rows and projected exports', async () => {
    for (const value of [
      input([location, stock, catalog], { schemaVersion: 3 }),
      input([location, { ...stock, household_id: 'different' }, catalog]),
      input([location, stock, catalog], { rowCount: 99 }),
      input([location, stock, catalog, row('future_kind', 'future')])
    ]) {
      await expect(planStorageTransformation(value)).rejects.toThrow();
    }
  });

  test('blocks unhandled live location or catalogue references without changing historical labels', async () => {
    const extra = row('meal', 'meal', { portions: 0, name: 'Recipe', experimental: { product: catalog.id } });
    const result = await planStorageTransformation(input([location, stock, catalog, extra]));
    expect(result.status).toBe('review-required');
    expect(result.issues).toContainEqual({ kind: 'meal', id: 'meal', reason: 'unmapped-live-reference' });
  });

  test('blocks a conflicting explicit recipe product reference', async () => {
    const meal = row('meal', 'meal', { portions: 0, ingredients: [{ stockId: stock.id, productId: 'unexpected', qty: 1 }] });
    const result = await planStorageTransformation(input([location, stock, catalog, meal]));
    expect(result.status).toBe('review-required');
    expect(result.rows).toBeUndefined();
  });

  test('produces deterministic results independent of input row order', async () => {
    const source = input([location, stock, catalog, seed]);
    expect(await planStorageTransformation(source)).toEqual(await planStorageTransformation(input([...source.rows].reverse())));
  });

  test('preserves unknown physical availability and does not invent an opened remaining quantity', async () => {
    const source = replace(stock, { productId: null, packSize: null, packUnit: null, openedRemaining: null, remainingEstimated: false });
    const result = await planStorageTransformation(input([location, source]));
    expect(result.status).toBe('planned');
    expect(result.rows.find(record => record.kind === 'product').data).toMatchObject({ packSize: null, packUnit: null });
    expect(outputRow(result, stock.id).data).toMatchObject({ opened: 1, openedRemaining: null, remainingEstimated: false });
  });

  test.each([
    { packSize: 400, packUnit: 'g', openedRemaining: null, remainingEstimated: false },
    { packSize: 0.4, packUnit: 'kg', openedRemaining: 150.125, remainingEstimated: true },
    { packSize: 0.5, packUnit: 'l', openedRemaining: 0, remainingEstimated: false },
    { packSize: 500, packUnit: 'ml', openedRemaining: 123.456, remainingEstimated: false }
  ])('preserves physical quantities and uncertainty across unit normalization: %j', async fields => {
    const original = replace(stock, { productId: null, ...fields });
    const result = await planStorageTransformation(input([location, original]));
    expect(result.status).toBe('planned');
    const migrated = outputRow(result, stock.id).data;
    expect(migrated).toMatchObject({
      closed: original.data.closed, opened: original.data.opened,
      openedRemaining: fields.openedRemaining, remainingEstimated: fields.remainingEstimated
    });
  });

  test('rejects fractional piece quantities rather than applying a physical tolerance', async () => {
    const original = replace(stock, { productId: null, packSize: 10, packUnit: 'Stk', openedRemaining: 2.001 });
    const result = await planStorageTransformation(input([location, original]));
    expect(result.status).toBe('review-required');
    expect(result.rows).toBeUndefined();
  });

  test('keeps the original source isolated from mutable output rows', async () => {
    const source = input([location, stock, catalog]);
    const plan = await planStorageTransformation(source);
    plan.retiredCatalogRows[0].data.priceHistory[0].price = 100;
    outputRow(plan, stock.id).data.closed = 100;
    expect(source.rows[2].data.priceHistory[0].price).toBe(2);
    expect(source.rows[1].data.closed).toBe(3);
  });

  test('the CLI reports counts and fixed reasons only, not private rows or exceptions', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'storage-transform-'));
    const path = join(dir, 'fictional.json');
    const script = fileURLToPath(new URL('../../scripts/storage-migration-transform.mjs', import.meta.url));
    try {
      for (const [source, expected] of [
        [input([location, stock, catalog]), 0],
        [input([location, replace(stock, { openedRemaining: -1 }), catalog]), 2],
        [input([location, stock, catalog], { schemaVersion: 3 }), 1]
      ]) {
        await writeFile(path, JSON.stringify([{ preflight_input: source }]));
        const result = spawnSync(process.execPath, [script, path], { encoding: 'utf8' });
        expect(result.status).toBe(expected);
        if (expected !== 1) expect(JSON.parse(result.stdout).safeToApply).toBe(false);
        for (const privateValue of [householdId, 'Fictional beans', '0001234', 'stock-1', 'Keep for the weekend', 'offer-1']) {
          expect(result.stdout + result.stderr).not.toContain(privateValue);
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('exports full payloads under a new read-only source contract', async () => {
    const sql = await readFile(new URL('../../supabase/operations/storage_migration_full_export.sql', import.meta.url), 'utf8');
    expect(sql).toContain("'schemaVersion', 4");
    expect(sql).toContain('SELECT i.household_id, i.id, i.kind, i.data');
    expect(sql).toContain('public.inventory_operations');
    expect(sql).not.toMatch(/^\s*(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE)\b/im);
  });
});
