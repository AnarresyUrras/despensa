import { expect, test } from 'vitest';
import { prepareReviewedShoppingPurchase, applyReviewedShoppingPurchase, shoppingPurchaseExpectation } from '../../src/domain/reviewedShoppingPurchase.js';

const item = { id: 'list-1', name: 'Beans', qty: 2000, unit: 'g', done: false };
const existing = { id: 'stock-1', name: 'Beans', unit: 'Dosen', packSize: 400, packUnit: 'g', closed: 1, opened: 0, location: 'Cans', expiry: '' };
const location = { id: 'loc-1', name: 'Cans' };
const fixture = () => ({ shopping: [structuredClone(item)], stock: [structuredClone(existing)], categories: [location], freezerLog: [] });
const draft = { shopping: shoppingPurchaseExpectation(item), stockId: 'stock-1', name: 'Beans',
  locationId: 'loc-1', unit: 'Dosen', packSize: 400, packUnit: 'g', expiry: '', packages: 2 };
const op = '9d845914-8a0d-4ed1-bf4b-a7772b154524';

test('credits actual packages, reduces the manual physical request and leaves other stock alone', () => {
  const data = fixture();
  const payload = prepareReviewedShoppingPurchase(data, draft);
  applyReviewedShoppingPurchase(data, payload, op);
  expect(data.stock[0].closed).toBe(3);
  expect(data.shopping[0]).toMatchObject({ qty: 1200, done: false });
  expect(data.freezerLog).toHaveLength(1);
  expect(() => applyReviewedShoppingPurchase(data, payload, op)).not.toThrow();
  expect(data.stock[0].closed).toBe(3);
});

test('creates an unknown product only after an explicit location and size; full fulfillment removes the item', () => {
  const data = fixture();
  data.stock = [];
  const payload = prepareReviewedShoppingPurchase(data, { ...draft, stockId: null, packages: 5 });
  applyReviewedShoppingPurchase(data, payload, op);
  expect(data.stock).toEqual([expect.objectContaining({ name: 'Beans', location: 'Cans', packSize: 400, closed: 5 })]);
  expect(data.shopping).toEqual([]);
});

test('rejects stale shopping, deleted locations, different package sizes and missing physical metadata without writes', () => {
  for (const change of [
    data => { data.shopping[0].qty = 1600; },
    data => { data.categories = []; },
    data => { data.stock[0].packSize = 500; }
  ]) {
    const data = fixture();
    change(data);
    const before = structuredClone(data);
    expect(() => prepareReviewedShoppingPurchase(data, draft)).toThrow();
    expect(data).toEqual(before);
  }
  expect(() => prepareReviewedShoppingPurchase(fixture(), { ...draft, stockId: null, packSize: null, packUnit: null })).toThrow();
});

test('quantities without a physical unit use the selected stock counting unit', () => {
  const data = fixture();
  data.shopping[0].unit = null;
  data.shopping[0].qty = 3;
  const payload = prepareReviewedShoppingPurchase(data, { ...draft, shopping: shoppingPurchaseExpectation(data.shopping[0]) });
  applyReviewedShoppingPurchase(data, payload, op);
  expect(data.shopping[0].qty).toBe(1);
});

test('already checked is not purchased; explicit review processes it and clears the check on partial fulfillment', () => {
  const data = fixture();
  data.shopping[0].done = true;
  const payload = prepareReviewedShoppingPurchase(data, { ...draft, shopping: shoppingPurchaseExpectation(data.shopping[0]) });
  applyReviewedShoppingPurchase(data, payload, op);
  expect(data.shopping[0]).toMatchObject({ qty: 1200, done: false });
});

test('accepts a linked manual item only for its actual stock and removes or reduces the requirement', () => {
  const data = fixture();
  data.shopping = [{ id: 'linked', name: 'Beans', stockId: existing.id, qty: 3, done: false }];
  const linked = { ...draft, shopping: shoppingPurchaseExpectation({ ...data.shopping[0], unit: 'Dosen' }) };
  const payload = prepareReviewedShoppingPurchase(data, linked);
  expect(() => prepareReviewedShoppingPurchase(data, { ...linked, stockId: null })).toThrow();
  applyReviewedShoppingPurchase(data, payload, op);
  expect(data.shopping[0]).toMatchObject({ qty: 1, stockId: existing.id, done: false });
  expect(data.stock[0].closed).toBe(3);
});

test('recalculates a virtual restock requirement instead of writing a second shopping row', () => {
  const data = fixture();
  data.stock[0].min = 5;
  data.shopping = [{ id: 'check:auto:stock-1', checkedFor: 'auto:stock-1', auto: true, qty: 4, unit: 'Dosen' }];
  const request = { ...draft, shopping: shoppingPurchaseExpectation({ id: 'auto:stock-1', stockId: existing.id,
    name: 'Beans', unit: 'Dosen', qty: 4, done: false, auto: true }) };
  const payload = prepareReviewedShoppingPurchase(data, request);
  applyReviewedShoppingPurchase(data, payload, op);
  expect(data.stock[0].closed).toBe(3);
  expect(data.shopping).toEqual([]);
  expect(() => prepareReviewedShoppingPurchase(data, request)).toThrow();
});

test('rejects a restock request when its original counting unit changed', () => {
  const data = fixture();
  data.shopping = [{ id: 'restock:1', name: 'Beans', stockId: existing.id, qty: 3, unit: 'Packungen', done: false }];
  expect(() => prepareReviewedShoppingPurchase(data, { ...draft, shopping: shoppingPurchaseExpectation(data.shopping[0]) })).toThrow();
});

test('does not silently reinterpret an explicitly stored physical linked quantity as package count', () => {
  const data = fixture();
  data.shopping = [{ id: 'linked', name: 'Beans', stockId: existing.id, qty: 2000, unit: 'g', done: false }];
  expect(() => prepareReviewedShoppingPurchase(data, { ...draft,
    shopping: shoppingPurchaseExpectation({ ...data.shopping[0], unit: 'Dosen' }) })).toThrow();
});
