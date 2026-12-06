import { describe, test, expect } from 'vitest';
import { __internals } from '../../src/App.jsx';

const { emptyData, demoData } = __internals;

const inventoryKeys = [
  'stock',
  'freezerMeals',
  'freezerLog',
  'catalog',
  'shopping',
  'plan',
  'purchases',
  'cooks'
];

describe('SEC-01: Household initialization', () => {
  test('new households contain no preloaded inventory data', () => {
    const data = emptyData();

    for (const key of inventoryKeys) {
      expect(data[key], key).toEqual([]);
    }
  });

  test('new households contain only default categories', () => {
    expect(emptyData().categories).toEqual([
      { id: 'cat:schrank-1', name: 'Schrank 1' },
      { id: 'cat:schrank-2', name: 'Schrank 2' },
      { id: 'cat:kuehlschrank', name: 'Kühlschrank' }
    ]);
  });

  test('empty households do not share mutable state', () => {
    const first = emptyData();
    const second = emptyData();

    first.stock.push({ id: 'test-stock', name: 'Test product' });
    first.categories[0].name = 'Modified category';

    expect(second.stock).toEqual([]);
    expect(second.categories[0].name).toBe('Schrank 1');
  });

  test('demo mode provides dedicated fictional data', () => {
    const data = demoData();

    expect(data.catalog.length).toBeGreaterThan(0);
    expect(data.freezerMeals.length).toBeGreaterThan(0);

    for (const key of inventoryKeys) {
      for (const item of data[key]) {
        expect(item.id).toMatch(/^demo-/);
      }
    }
  });

  test('demo datasets do not share mutable state', () => {
    const first = demoData();
    const second = demoData();

    const originalName = second.catalog[0].name;

    first.catalog[0].name = 'Modified product';
    first.freezerMeals.length = 0;

    expect(second.catalog[0].name).toBe(originalName);
    expect(second.freezerMeals.length).toBeGreaterThan(0);
  });
});