import { describe, expect, test } from 'vitest';
import {
  NORMALIZED_KINDS, applyNormalizedChanges, fromNormalizedRows, toNormalizedRows,
  selectResolvedStock, selectNormalizedLocationOptions, selectNormalizedStockGroups
} from '../../src/domain/normalizedHousehold.js';
import { fromRows, normalize, toRows, emptyData } from '../../src/domain/householdData.js';
import { loadHouseholdPages } from '../../src/services/cloudPagination.js';
import { planStorageTransformation } from '../../scripts/storage-migration-transform.mjs';
import { replaceConfirmedRows } from '../../src/services/outbox/confirmedRows.js';
import { ingredientReference, selectionReference, collectRecipeEquivalences } from '../../src/features/recipes/recipeEquivalences.js';
import { planWholePackageConsumption } from '../../src/features/recipes/wholePackageConsumption.js';
import { matchRecipeIngredient } from '../../src/features/recipes/ingredientMatching.js';
import { recipeAvailability } from '../../src/features/recipes/recipeAvailability.js';

const householdId = 'c0d29fff-f51b-4bdf-bffe-20c4c58cd533';
const locationId = 'loc-11111111-1111-4111-8111-111111111111';
const location2Id = 'loc-22222222-2222-4222-8222-222222222222';
const categoryId = 'cat-33333333-3333-4333-8333-333333333333';
const productId = 'product-44444444-4444-4444-8444-444444444444';
const row = (kind, id, fields = {}) => ({ household_id: householdId, kind, id, data: { id, ...fields } });
const location = row('location', locationId, { type: 'cabinet', number: 1, customName: null });
const location2 = row('location', location2Id, { type: 'custom', customName: 'Pantry' });
const category = row('category', categoryId, { name: 'Dry ingredients', defaultLocationId: locationId });
const product = row('product', productId, {
  name: 'Fictional beans', ean: '0001234', categoryId, defaultLocationId: null,
  packSize: 400, packUnit: 'g', stockUnit: 'cans', usage: 'ingredient'
});
const stock = row('stock', 'stock-1', { productId, locationId, closed: 3, opened: 1, openedRemaining: 150, remainingEstimated: true, min: 2, expiry: '2030-01-02', notes: 'Keep' });
const stock2 = row('stock', 'stock-2', { ...stock.data, id: 'stock-2', locationId: location2Id, closed: 1, opened: 0, openedRemaining: null, remainingEstimated: false });
const meal = row('meal', 'meal-1', {
  name: 'Fictional recipe', recipeIngredients: [{ name: 'Beans', qty: 1000, unit: 'g', stockId: stock.id, productId, productEan: '0001234' }],
  portions: 2, location: 'Freezer A'
});
const shopping = row('shopping', 'auto:stock-1', { stockId: stock.id, productId, auto: true, done: false, qty: 2 });
const historical = row('purchase', 'purchase-1', { productId: 'old-catalog', name: 'Old label', price: 2.49 });
const layout = row('kitchen_layout', 'layout-1', { walls: [{ id: 'wall', furniture: [{ id: 'furniture', locationId, width: 90 }] }] });
const records = [location, location2, category, product, stock, stock2, meal, shopping, historical, layout];
const replace = (record, fields) => ({ ...record, data: { ...record.data, ...fields } });
const withChange = (record, replacement) => records.map(item => item.id === record.id ? replacement : item);
const read = rows => fromNormalizedRows(rows, householdId);

describe('BUG-143 normalized runtime storage boundary', () => {
  test('reads and serializes independent row types with no copies of product metadata on stock', () => {
    const data = read(records);
    expect(data.storageVersion).toBe(2);
    expect(data.householdId).toBe(householdId);
    expect(data.products).toEqual([product.data]);
    expect(data.locations).toEqual([location.data, location2.data]);
    expect(data.categories).toEqual([category.data]);
    expect(data.stock).toEqual([stock.data, stock2.data]);
    expect(data.catalog).toBeUndefined();
    expect(data.purchases).toEqual([historical.data]);
    expect(Object.values(NORMALIZED_KINDS)).not.toContain('cat');
    expect(toNormalizedRows(data, householdId).sort((a,b) => a.id.localeCompare(b.id)))
      .toEqual([...records].sort((a,b) => a.id.localeCompare(b.id)));
    expect(read(toNormalizedRows(data, householdId))).toEqual(data);
  });

  test('roundtrips optional average item mass without copying it to stock and rejects invalid values', () => {
    for(const averageItemGrams of [100.5,null]){
      const data=read(withChange(product,replace(product,{averageItemGrams})));
      expect(data.products[0].averageItemGrams).toBe(averageItemGrams);
      expect(read(toNormalizedRows(data,householdId))).toEqual(data);
      expect(data.stock).toEqual([stock.data,stock2.data]);
    }
    for(const averageItemGrams of [0,-1,'100',Infinity,Number.MAX_SAFE_INTEGER+1]){
      expect(()=>read(withChange(product,replace(product,{averageItemGrams})))).toThrow();
    }
  });

  test('roundtrips explicit concentrate yield without altering stock and rejects invalid evidence',()=>{
    for(const preparedYield of [null,{grams:150,liters:7.5}]){
      const data=read(withChange(product,replace(product,{preparedYield})));
      expect(data.products[0].preparedYield).toEqual(preparedYield);
      expect(read(toNormalizedRows(data,householdId))).toEqual(data);
      expect(data.stock).toEqual([stock.data,stock2.data]);
    }
    for(const preparedYield of [0,{},[],{grams:0,liters:7.5},{grams:150,liters:'7.5'},{grams:150,liters:7.5,extra:1}]){
      expect(()=>read(withChange(product,replace(product,{preparedYield})))).toThrow();
    }
  });

  test('never initializes defaults, generates identities or drops an unrecognized row', () => {
    const data = read([]);
    expect(data.locations).toEqual([]);
    expect(data.products).toEqual([]);
    expect(data.categories).toEqual([]);
    expect(() => read([row('future', 'unknown')])).toThrow();
    expect(() => read([row('cat', 'old', { name: 'Old location' })])).toThrow();
    expect(() => read([row('catalog', 'old', { name: 'Old product' })])).toThrow();
    expect(() => read([location, { ...location, kind: 'product' }])).toThrow();
    expect(() => read([{ ...location, data: { ...location.data, id: 'different' } }])).toThrow();
    expect(() => read([{ ...location, household_id: 'another-household' }])).toThrow();
    expect(() => toNormalizedRows(read(records), 'another-household')).toThrow();
    expect(() => applyNormalizedChanges(read(records), 'another-household', {})).toThrow();
  });

  test('resolves display metadata through IDs, including shared stock and translated labels', () => {
    const data = read(records);
    const translate = (key, values) => key === 'locations.cabinet' ? 'Armario ' + values.number : 'Never used';
    const views = selectResolvedStock(data, { translateLocation: translate, translateStockUnit: unit => ({ cans: 'latas' })[unit] });
    expect(views[0]).toMatchObject({ name: 'Fictional beans', location: 'Armario 1', locationId,
      unit: 'latas', packSize: 400, packUnit: 'g', categoryId, usage: 'ingredient', closed: 3 });
    expect(views[1]).toMatchObject({ name: 'Fictional beans', location: 'Pantry', locationId: location2Id, closed: 1 });
    expect(selectNormalizedLocationOptions(data, translate)).toEqual([
      { id: locationId, name: 'Armario 1' }, { id: location2Id, name: 'Pantry' }
    ]);
    const groups = selectNormalizedStockGroups(data, { translateLocation: () => 'Pantry' });
    expect(groups.map(group => [group.location.id, group.items.map(item => item.id)]))
      .toEqual([[locationId, [stock.id]], [location2Id, [stock2.id]]]);
    expect(data.stock[0].name).toBeUndefined();
    // Display projections can never be passed off as canonical stock.
    expect(() => toNormalizedRows({ ...data, stock: views }, householdId)).toThrow();
  });

  test('renames a location and product by updating only their own rows', () => {
    const before = read(records);
    const after = applyNormalizedChanges(before, householdId, { upserts: [
      replace(location, { customName: 'Top shelf' }), replace(product, { name: 'Renamed beans' })
    ] });
    expect(after.stock).toEqual(before.stock);
    expect(after.kitchenLayouts).toEqual(before.kitchenLayouts);
    expect(after.categories).toEqual(before.categories);
    expect(after.freezerMeals).toEqual(before.freezerMeals);
    expect(after.purchases).toEqual(before.purchases);
    expect(selectResolvedStock(after).map(item => [item.name, item.location]))
      .toEqual([['Renamed beans', 'Top shelf'], ['Renamed beans', 'Pantry']]);
    expect(selectResolvedStock(before)[0].name).toBe('Fictional beans');
  });

  test('moves stock by changing only its location ID and does not change the default', () => {
    const before = read(records);
    const after = applyNormalizedChanges(before, householdId, { upserts: [replace(stock, { locationId: location2Id })] });
    expect(after.stock[0]).toEqual({ ...stock.data, locationId: location2Id });
    expect(after.products).toEqual(before.products);
    expect(after.categories).toEqual(before.categories);
  });

  test.each([
    [stock, { name: 'Duplicated master data' }],
    [stock, { productId: 'unknown-product' }],
    [stock, { locationId: 'unknown-location' }],
    [stock, { closed: -1 }],
    [stock, { openedRemaining: 401 }],
    [stock, { opened: 0 }],
    [product, { packUnit: null }],
    [product, { stockUnit: null }],
    [product, { defaultLocationId: 'unknown-location' }],
    [product, { categoryId: 'unknown-category' }],
    [category, { defaultLocationId: 'unknown-location' }],
    [location, { number: 0 }],
    [meal, { recipeIngredients: [{ stockId: stock.id, productId: 'unknown', qty: 1 }] }],
    [shopping, { productId: 'unknown' }]
  ])('rejects invalid master data or live references in %s', (record, fields) => {
    expect(() => read(withChange(record, replace(record, fields)))).toThrow();
  });

  test('does not silently merge duplicate barcodes, delete a referenced location, or mutate the source on failure', () => {
    const data = read(records);
    const duplicate = row('product', 'product-55555555-5555-4555-8555-555555555555', { ...product.data, id: 'product-55555555-5555-4555-8555-555555555555' });
    expect(() => applyNormalizedChanges(data, householdId, { upserts: [duplicate] })).toThrow();
    expect(() => applyNormalizedChanges(data, householdId, { deletedIds: [locationId] })).toThrow();
    expect(() => applyNormalizedChanges(data, householdId, { deletedIds: [stock.id] })).toThrow();
    expect(() => applyNormalizedChanges(data, householdId, { upserts: [replace(stock, { closed: 10 })], deletedIds: [stock.id] })).toThrow();
    expect(data).toEqual(read(records));
  });

  test('retains a product identity when a previously referenced stock row is removed', () => {
    const data = read(records.filter(record => record.id !== shopping.id));
    const after = applyNormalizedChanges(data, householdId, { deletedIds: [stock.id] });
    expect(after.products).toEqual(data.products);
    expect(after.freezerMeals[0].recipeIngredients[0].productId).toBe(productId);
    expect(selectResolvedStock(after)).toHaveLength(1);
    // Availability must find the same product in a different location,
    // even when the ingredient uses a different name from the product.
    expect(recipeAvailability(after.freezerMeals, selectResolvedStock(after))[0])
      .toMatchObject({ missing: 600, available: 400, status: 'short' });
  });

  test('uses the normalized recipe product reference without barcode or stock identity and never falls back to another same-name product', () => {
    const data = read(records);
    const resolved = selectResolvedStock(data);
    const unrelated = { ...resolved[0], id: 'unrelated-stock', productId: 'unrelated-product', name: 'Beans', closed: 100, opened: 0 };
    const recipe = { recipeIngredients: [{ name: 'Beans', productId, qty: 2000, unit: 'g' }] };
    expect(recipeAvailability([recipe], [...resolved, unrelated])[0]).toMatchObject({
      missing: 250, available: 1750, status: 'short'
    });
  });

  test('normalized product selections and reusable recipe references preserve product identity', () => {
    const data = read(records);
    const resolved = selectResolvedStock(data);
    const ref = selectionReference(resolved[0], { storageVersion: 2 });
    expect(ref).toEqual({ stockId: stock.id, productEan: '0001234', productId });
    expect(ingredientReference({ name: 'Beans', productId, reuseMapping: true })).toEqual({ productId, reuseMapping: true });
    expect(collectRecipeEquivalences([{ recipeIngredients: [{ name: 'Beans', productId, reuseMapping: true }] }]))
      .toEqual([{ ingredientName: 'Beans', productId, reuseMapping: true }]);
    expect(matchRecipeIngredient({ name: 'Beans', productId }, [resolved[0], { ...resolved[1], productId: 'other', name: 'Beans' }]))
      .toMatchObject({ status: 'matched', stockId: stock.id });
    expect(matchRecipeIngredient({ name: 'Beans', productId: 'missing' }, resolved)).toMatchObject({ status: 'unmatched' });
    expect(planWholePackageConsumption({ recipeIngredients: [{ name: 'Beans', productId, qty: 400, unit: 'g' }] }, [resolved[0]]))
      .toEqual({ ingredients: [{ stockId: stock.id, name: 'Fictional beans', qty: 1 }], unresolved: [] });
  });

  test('rejects v2 input on legacy readers, normalizers and writers rather than losing fields', () => {
    const data = read(records);
    expect(() => fromRows(records)).toThrow();
    expect(() => fromRows([stock])).toThrow();
    expect(() => replaceConfirmedRows([stock])).toThrow();
    expect(() => normalize(data)).toThrow();
    expect(() => normalize({ stock: [stock.data] })).toThrow();
    expect(() => toRows(data, householdId)).toThrow();
    expect(() => toRows({ ...emptyData(), stock: [stock.data] }, householdId)).toThrow();
  });

  test('accepts version-07B transformation results without adapting or dropping raw payloads', async () => {
    const legacy = [
      row('cat', 'old-location', { name: 'Shelf' }),
      row('stock', 'old-stock', { name: 'Beans', ean: '001', location: 'Shelf', unit: 'Dosen', closed: 1, opened: 0, packSize: 400, packUnit: 'g' }),
      row('meal', 'old-meal', { portions: 0, small: 0, recipeIngredients: [{ name: 'Beans', stockId: 'old-stock', qty: 100, unit: 'g' }] })
    ];
    const result = await planStorageTransformation({
      schemaVersion: 4, householdId, rowCount: legacy.length, rows: legacy, catalogReferenceIds: [],
      consumptionRules: [], restockEpisodeCount: 0, inventoryOperationCount: 0, archivePending: false
    });
    expect(result.status).toBe('planned');
    const data = read(result.rows);
    expect(data.stock).toHaveLength(1);
    expect(recipeAvailability(data.freezerMeals, selectResolvedStock(data))[0].status).toBe('available');
  });

  test('allows paginated normalized reads only when explicitly selected, and validates the whole result', async () => {
    const pages = rows => {
      let cursor;
      const query = {
        select: () => query, eq: () => query, gt: (_key, value) => { cursor = value; return query; },
        limit: () => query,
        order: async () => ({ data: rows.filter(item => !cursor || item.id > cursor).sort((a,b) => a.id < b.id ? -1 : 1).slice(0, 2), error: null })
      };
      return { from: () => query };
    };
    const source = records.map((record, index) => ({ ...record, seq: index + 1 }));
    await expect(loadHouseholdPages(pages(source), householdId)).rejects.toThrow();
    const result = await loadHouseholdPages(pages(source), householdId, { storageVersion: 2 });
    expect(read(result)).toEqual(read(records));
    await expect(loadHouseholdPages(pages(source.filter(record => record.id !== productId)), householdId, { storageVersion: 2 })).rejects.toThrow();
  });
});


test('round-trips explicit recipe spoon weights on the product row and rejects invalid wire values',()=>{
  const evidence={el:5,elHeaped:8,tl:2};
  const updated=withChange(product,replace(product,{recipeSpoonGrams:evidence}));
  const data=read(updated);
  expect(data.products[0].recipeSpoonGrams).toEqual(evidence);
  expect(data.stock).toEqual([stock.data,stock2.data]);
  expect(toNormalizedRows(data,householdId).find(row=>row.id===productId).data.recipeSpoonGrams).toEqual(evidence);
  for(const recipeSpoonGrams of [{el:'5'},{el:0},{el:Infinity},{other:5},[]])expect(()=>read(withChange(product,replace(product,{recipeSpoonGrams})))).toThrow();
});
