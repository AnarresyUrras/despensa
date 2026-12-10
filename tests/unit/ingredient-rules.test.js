import { describe, expect, test, vi } from 'vitest';

import {
  defaultStock,
  resolveStock
} from '../../src/features/inventory/stockRules.js';

import {
  consumeIngredients
} from '../../src/features/recipes/ingredientRules.js';

describe('ARCH-07: Inventory and ingredient rules', () => {
  test('creates independent stock records with fresh identifiers', () => {
    const a = defaultStock('Fictional rice');
    const b = defaultStock('Fictional rice');

    expect(a.id).not.toBe(b.id);

    expect(a).toMatchObject({
      name: 'Fictional rice',
      location: 'Schrank 1',
      closed: 0,
      opened: 0,
      unit: 'Packungen',
      expiry: '',
      notes: '',
      min: 0,
      ean: ''
    });

    a.opened = 3;

    expect(b.opened).toBe(0);
    expect(defaultStock('Milk', 'Custom').location).toBe('Custom');
  });

  test('prefers the explicit stock ID over a conflicting ingredient name', () => {
    const first = { id: 'first', name: 'Rice' };
    const second = { id: 'second', name: 'Pasta' };

    expect(resolveStock(
      [first, second],
      { stockId: 'second', name: 'Rice' }
    )).toBe(second);

    expect(resolveStock(
      [first, second],
      { stockId: 'missing', name: ' rice ' }
    )).toBe(first);
  });

  test('consumes opened packages before closed packages and logs only the deduction', () => {
    const item = {
      id: 'rice',
      name: 'Rice',
      opened: 2,
      closed: 5
    };

    const d = { stock: [item] };
    const meal = {
      ingredients: [{
        stockId: 'rice',
        name: 'Rice',
        qty: 4
      }]
    };

    const logMove = vi.fn();

    const result = consumeIngredients(
      d, meal, 'Fictional recipe', logMove
    );

    expect(item.opened).toBe(0);
    expect(item.closed).toBe(3);

    expect(result.used).toHaveLength(1);
    expect(result.missing).toEqual([]);

    expect(logMove).toHaveBeenCalledTimes(1);

    expect(logMove).toHaveBeenCalledWith(
      d,
      item,
      'out',
      4,
      'Fictional recipe',
      'stock'
    );
  });

  test('reports shortages without negative quantities or logging untracked ingredients', () => {
    const item = {
      id: 'rice',
      name: 'Rice',
      opened: 1,
      closed: 1
    };

    const empty = {
      id: 'pasta',
      name: 'Pasta',
      opened: 0,
      closed: 0
    };

    const unrelated = {
      id: 'oil',
      name: 'Oil',
      opened: 1,
      closed: 2
    };

    const d = {
      stock: [item, empty, unrelated]
    };

    const meal = {
      ingredients: [
        { stockId: 'rice', name: 'Rice', qty: 5 },
        { stockId: 'pasta', name: 'Pasta', qty: 2 },
        { stockId: '', name: 'Untracked ingredient', qty: 3 }
      ]
    };

    const logMove = vi.fn();

    const result = consumeIngredients(
      d, meal, 'Fictional recipe', logMove
    );

    expect(item).toMatchObject({
      opened: 0,
      closed: 0
    });

    expect(empty).toMatchObject({
      opened: 0,
      closed: 0
    });

    expect(unrelated).toMatchObject({
      opened: 1,
      closed: 2
    });

    expect(result.used).toHaveLength(1);

    expect(result.missing).toEqual([
      { name: 'Rice', qty: 3 },
      { name: 'Pasta', qty: 2 }
    ]);

    expect(logMove).toHaveBeenCalledTimes(1);

    expect(logMove).toHaveBeenCalledWith(
      d,
      item,
      'out',
      2,
      'Fictional recipe',
      'stock'
    );
  });
});
