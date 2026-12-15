import { test, expect } from 'vitest';
import { planWholePackageConsumption } from '../../src/features/recipes/wholePackageConsumption.js';

const rice = { id: 'a', name: 'Reis', packSize: 500, packUnit: 'g', closed: 3, opened: 0 };
const meal = (qty, extra = {}) => ({ recipeIngredients: [{ name: 'Reis', qty, unit: 'g', ...extra }] });

test('resolves current package sizes without persisting package counts in recipes', () => {
  expect(planWholePackageConsumption(meal(1000), [rice]).ingredients).toEqual([{ stockId: 'a', name: 'Reis', qty: 2 }]);
  expect(planWholePackageConsumption(meal(1000), [{ ...rice, id: 'b', packSize: 1000 }]).ingredients).toEqual([{ stockId: 'b', name: 'Reis', qty: 1 }]);
});
test('never rounds or deducts partially available ingredients', () => {
  for (const qty of [750, 2000]) {
    expect(planWholePackageConsumption(meal(qty), [rice])).toEqual({ ingredients: [], unresolved: ['Reis'] });
  }
});
test('does not count an opened package as a full package', () => {
  expect(planWholePackageConsumption(meal(500), [{ ...rice, closed: 0, opened: 1, openedRemaining: 300 }]).ingredients).toEqual([]);
});
test('reuses confirmed references after stock identity changes', () => {
  const saved = [meal(500, { stockId: 'old', productEan: '123', reuseMapping: true })];
  expect(planWholePackageConsumption(meal(500), [{ ...rice, name: 'Basmati', ean: '123' }], saved).ingredients[0].stockId).toBe('a');
});
test('does not guess between multiple eligible products', () => {
  expect(planWholePackageConsumption(meal(500), [rice, { ...rice, id: 'b' }]).unresolved).toEqual(['Reis']);
});
test('does not fall back to name for a stale explicit reference', () => {
  expect(planWholePackageConsumption(meal(500, { stockId: 'old' }), [rice]).ingredients).toEqual([]);
});
test('reserves packages once and does not mutate the inputs', () => {
  const recipe = { recipeIngredients: [...meal(1000).recipeIngredients, ...meal(1000).recipeIngredients] };
  const stock = [rice];
  const before = structuredClone(stock);
  expect(planWholePackageConsumption(recipe, stock)).toEqual({ ingredients: [{ stockId: 'a', name: 'Reis', qty: 2 }], unresolved: ['Reis'] });
  expect(stock).toEqual(before);
});
test('skips unknown package metadata and unsupported units', () => {
  expect(planWholePackageConsumption(meal(500), [{ ...rice, packSize: null }]).ingredients).toEqual([]);
  expect(planWholePackageConsumption({ recipeIngredients: [{ name: 'Reis', qty: 1, unit: 'EL' }] }, [rice]).ingredients).toEqual([]);
});
