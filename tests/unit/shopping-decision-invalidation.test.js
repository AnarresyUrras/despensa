import { describe, test, expect } from 'vitest';
import {
  deriveShoppingRequirements,
  projectShoppingState,
  selectShoppingItems,
  setShoppingChecked,
  syncAutoShopping
} from '../../src/features/shopping/shoppingRequirements.js';

const now = Date.parse('2026-01-01T10:00:00Z');

function stockSnapshot() {
  return {
    stock: [{ id: 's1', name: 'Fictional beans', closed: 2, opened: 0, min: 4, unit: 'Dosen' }],
    freezerMeals: [], cooks: [], shopping: []
  };
}

function visible(d, id) {
  return selectShoppingItems(projectShoppingState(d, now)).find(item => item.id === id);
}

function checkedSnapshot() {
  const d = stockSnapshot();
  const projection = projectShoppingState(d, now);
  expect(setShoppingChecked(projection, 'auto:s1', true)).toBe(true);
  d.shopping = projection.shopping.filter(item => item.checkedFor === 'auto:s1');
  return d;
}

describe('BUG-01: Durable shopping decision invalidation', () => {
  test.each([
    ['larger shortage', { closed: 1 }],
    ['different unit', { unit: 'Gläser' }],
    ['covered shortage', { closed: 4 }]
  ])('does not revive a server-invalidated check after %s returns to its former state', (_label, change) => {
    const d = checkedSnapshot();
    const original = structuredClone(d.stock[0]);
    expect(visible(d, 'auto:s1').checked).toBe(true);
    Object.assign(d.stock[0], change);
    expect(visible(d, 'auto:s1')?.checked ?? false).toBe(false);

    // Simulate the authoritative tombstone delivered by the SQL trigger.
    d.shopping[0].invalidated = true;
    d.stock[0] = original;
    const before = structuredClone(d);
    expect(visible(d, 'auto:s1')).toMatchObject({ qty: 2, checked: false });
    expect(d).toEqual(before);

    const projected = projectShoppingState(d, now);
    expect(setShoppingChecked(projected, 'auto:s1', true)).toBe(true);
    const fresh = projected.shopping.find(item => item.checkedFor === 'auto:s1');
    expect(fresh.decisionToken).not.toBe(d.shopping[0].decisionToken);
    expect(fresh.invalidated).toBeUndefined();
    expect(selectShoppingItems(projected).find(item => item.id === 'auto:s1').checked).toBe(true);
  });

  test('keeps local checks invalid after a shortage increase and reversal', () => {
    const d = stockSnapshot();
    syncAutoShopping(d, { now });
    setShoppingChecked(d, 'auto:s1', true);
    d.stock[0].closed = 1;
    syncAutoShopping(d, { now });
    d.stock[0].closed = 2;
    syncAutoShopping(d, { now });
    expect(visible(d, 'auto:s1')).toMatchObject({ qty: 2, checked: false });
  });

  test('reopens an insufficient legacy free-ingredient check without inventing a purchase', () => {
    const d = {
      stock: [],
      freezerMeals: [{ id: 'm1', name: 'Fictional recipe', ingredients: [{ stockId: '', name: 'Onion', qty: 3 }] }],
      cooks: [{ id: 'cook:1', mealId: 'm1' }],
      shopping: [{ id: 'rez:onion', name: 'Onion', qty: 1, auto: true, done: true }]
    };
    const before = structuredClone(d);
    expect(visible(d, 'rez:onion')).toMatchObject({ qty: 3, done: false, checked: false });
    expect(d).toEqual(before);
    expect(deriveShoppingRequirements(d)).toHaveLength(1);
    d.shopping[0].invalidated = true;
    d.freezerMeals[0].ingredients[0].qty = 1;
    expect(visible(d, 'rez:onion')).toMatchObject({ qty: 1, done: false, checked: false });
  });

  test('preserves a sufficient legacy free check but does not show it after its recipe disappears', () => {
    const d = {
      stock: [],
      freezerMeals: [{ id: 'm1', name: 'Fictional recipe', ingredients: [{ stockId: '', name: 'Onion', qty: 1 }] }],
      cooks: [{ id: 'cook:1', mealId: 'm1' }],
      shopping: [{ id: 'rez:onion', name: 'Onion', qty: 1, auto: true, done: true }]
    };
    expect(visible(d, 'rez:onion').done).toBe(true);
    d.cooks = [];
    expect(visible(d, 'rez:onion')).toBeUndefined();
    syncAutoShopping(d, { now });
    expect(d.shopping).toEqual([]);
    d.cooks = [{ id: 'cook:1', mealId: 'm1' }];
    expect(visible(d, 'rez:onion')).toMatchObject({ qty: 1, done: false, checked: false });
  });
});
