import { describe, expect, test, vi } from 'vitest';
import { createCatalogActions } from '../../src/features/catalog/catalogActions.js';
import { addCatalogProductToStock } from '../../src/features/inventory/catalogStockRules.js';
import { applyLocalPurchase } from '../../src/features/spending/purchaseRules.js';

const product = {
  id: 'p', name: 'Beans', defaultLocation: 'Pantry',
  packSize: 1, unit: 'Stk', packSizeKnown: false, usualPrice: 2
};

function setup(size = '') {
  const data = { catalog: [{ ...product }], stock: [], purchases: [], categories: [{ id: 'pantry', name: 'Pantry' }] };
  const actions = createCatalogActions({
    dataRef: { current: data }, setMessage: vi.fn(),
    catalogForm: { name: 'Beans', size, unit: 'g', usual: '2', target: '1', defaultLocationId: 'pantry' },
    setCatalogForm: vi.fn(), setEditing: vi.fn(), formRetry: vi.fn(),
    update: (mutate, done) => { mutate(data); done?.(); }, logMove: vi.fn()
  });
  return { data, actions };
}

describe('RECIPE-03 catalog package provenance', () => {
  test('unknown receipt size is not physical inventory content', () => {
    const data = { stock: [] };
    expect(addCatalogProductToStock(data, product, 2)).toMatchObject({
      closed: 2, packSize: null, packUnit: null
    });
  });
  test('unknown purchase retains price but not synthetic physical size', () => {
    const data = { stock: [], purchases: [] };
    applyLocalPurchase(data, product, 'Rewe', 2, 1.5, vi.fn());
    expect(data.purchases[0]).toMatchObject({ qty: 2, price: 1.5 });
    expect(data.stock[0]).toMatchObject({ closed: 2, packSize: null, packUnit: null });
  });
  test('explicit one-piece package remains known', () => {
    expect(addCatalogProductToStock({ stock: [] }, { ...product, packSizeKnown: true }, 1))
      .toMatchObject({ packSize: 1, packUnit: 'Stk' });
  });
  test('legacy package without a flag retains its existing interpretation', () => {
    const legacy = { ...product };
    delete legacy.packSizeKnown;
    expect(addCatalogProductToStock({ stock: [] }, legacy, 1))
      .toMatchObject({ packSize: 1, packUnit: 'Stk' });
  });
  test('empty catalog size stores an explicit unknown flag', () => {
    const { data, actions } = setup();
    actions.addCatalog({ preventDefault() {} });
    expect(data.catalog[1]).toMatchObject({ packSize: 1, unit: 'Stk', packSizeKnown: false });
  });
  test('explicit catalog size is marked known', () => {
    const { data, actions } = setup('500');
    actions.addCatalog({ preventDefault() {} });
    expect(data.catalog[1]).toMatchObject({ packSize: 500, unit: 'g', packSizeKnown: true });
  });
  test.each([['', 1, 'Stk', false], ['400', 400, 'g', true]])(
    'editing size %s preserves or confirms provenance', (size, packSize, unit, packSizeKnown) => {
      const { data, actions } = setup();
      actions.saveCatalog('p', { name: 'Beans', packSize: size, unit: 'g', usualPrice: 2,
        bestPrice: 2, targetPrice: 1, defaultLocationId: 'pantry' });
      expect(data.catalog[0]).toMatchObject({ packSize, unit, packSizeKnown });
    }
  );
});
