import { describe, expect, test } from 'vitest';
import {
  convertIngredientQuantity
} from '../../src/features/recipes/ingredientConversion.js';

describe('RECIPE-03: ingredient quantity conversion', () => {
  test.each([
    [250, 'g', 1000, 'g', 0.25],
    [250, 'g', 1, 'kg', 0.25],
    [600, 'g', 400, 'g', 1.5],
    [400, 'g', 200, 'g', 2],
    [2, 'kg', 500, 'g', 4],
    [250, 'ml', 1, 'l', 0.25],
    [1.5, 'l', 500, 'ml', 3],
    [2, 'Stück', 1, 'Stk', 2],
    [6, 'Stk', 10, 'Stück', 0.6],
    ['0,5', 'kg', 250, 'g', 2],
    ['1/2', 'kg', 250, 'g', 2],
    ['1 1/2', 'kg', 500, 'g', 3],
    [' 250 ', ' G ', 1, ' KG ', 0.25]
  ])(
    'converts %s %s with package size %s %s',
    (qty, unit, packageQty, packageUnit, expected) => {
      const result = convertIngredientQuantity(
        { qty, unit },
        { qty: packageQty, unit: packageUnit }
      );

      expect(result.status).toBe('converted');
      expect(result.quantity).toBeCloseTo(expected, 8);
    }
  );

  test.each([
    [250, 'g', 500, 'ml'],
    [250, 'ml', 500, 'g'],
    [2, 'EL', 500, 'ml'],
    [1, 'TL', 100, 'g'],
    [1, 'Prise', 500, 'g'],
    ['1-2', 'g', 500, 'g'],
    ['nach Bedarf', 'g', 500, 'g'],
    [null, 'g', 500, 'g'],
    [1, '', 500, 'g'],
    [0, 'g', 500, 'g'],
    [-10, 'g', 500, 'g'],
    [250, 'g', 0, 'g'],
    [250, 'g', -500, 'g'],
    [250, 'g', null, 'g'],
    [250, 'g', 500, ''],
    ['1/0', 'kg', 500, 'g'],
    [Infinity, 'g', 500, 'g'],
    [250, 'g', Infinity, 'g'],
    [NaN, 'g', 500, 'g'],
    [true, 'g', 500, 'g']
  ])(
    'requires review for %s %s with package size %s %s',
    (qty, unit, packageQty, packageUnit) => {
      const result = convertIngredientQuantity(
        { qty, unit },
        { qty: packageQty, unit: packageUnit }
      );

      expect(result.status).toBe('review-required');
      expect(result.quantity).toBeNull();
    }
  );

  test('does not assume an unknown package size', () => {
    const result = convertIngredientQuantity(
      { qty: 250, unit: 'g' },
      null
    );

    expect(result.status).toBe('review-required');
    expect(result.quantity).toBeNull();
  });

  test('does not mutate ingredient or package data', () => {
    const ingredient = { qty: 250, unit: 'g' };
    const packageSize = { qty: 1, unit: 'kg' };

    const originalIngredient = structuredClone(ingredient);
    const originalPackageSize = structuredClone(packageSize);

    convertIngredientQuantity(ingredient, packageSize);

    expect(ingredient).toEqual(originalIngredient);
    expect(packageSize).toEqual(originalPackageSize);
  });
});
