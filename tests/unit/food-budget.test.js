import { describe, expect, test } from 'vitest';
import {
  aggregateBudgetPurchases, basketComparison, basketEstimate, budgetCsv, budgetMonthRange, budgetProgress,
  csvCell, estimatedLine, hypotheticalAvoidedCost, inventoryEstimate, parseBudgetCents,
  recipeEstimate, recordedPriceIndex, validRange, wasteEstimate, expenseClassificationKey, spendingProjection
} from '../../src/features/spending/budgetAnalytics.js';

const product = { id: 'p', name: 'Rice', categoryId: 'c', packSize: 500, packUnit: 'g' };
const line = (extra = {}) => ({ productId: 'p', packageCount: 2, packSize: 500, packUnit: 'g', amountCents: 500, savingsCents: 100, ...extra });
const buy = (date, overrides = {}) => ({ id: date, date, retailerId: 'r', totalCents: 500, lines: [line()], ...overrides });
const data = { products: [product], categories: [{ id: 'c', name: 'Food' }], retailers: [{ id: 'r', name: 'Shop' }],
  stock: [], freezerMeals: [] };
const priceHistory = [buy('2026-03-01'), buy('2026-03-02', { totalCents: 600, lines: [line({ amountCents: 600 })] }),
  buy('2026-03-02', { totalCents: 300, lines: [line({ amountCents: 300, packageCount: 1 })] }),
  buy('2026-04-01', { totalCents: 800, lines: [line({ amountCents: 800 })] })];

describe('food budget accounting', () => {
  test('cash header once, mixed receipt expense-only deposit, coupon and historical refund reconcile exactly', () => {
    const purchases = [
      buy('2026-03-01', { totalCents: 520, couponCents: 30, lines: [line(), { productId: null, amountCents: 50 }] }),
      buy('2026-03-31', { totalCents: 300, lines: [] }),
      { id: 'refund', date: '2026-03-31', price: -1.2, qty: 1, shop: 'Shop' },
      buy('2026-04-01')
    ];
    const report = aggregateBudgetPurchases(data, purchases, '2026-03-01', '2026-03-31');
    expect(report.totalCents).toBe(700);
    expect(report.savingsCents).toBe(100);
    expect(report.categories).toEqual([
      { id: 'c', label: 'Food', amountCents: 500 },
      { id: 'unclassified', label: '', amountCents: 230 },
      { id: 'coupon', label: '', amountCents: -30 }
    ]);
    expect(report.shops).toEqual([{ id: 'Shop', label: 'Shop', amountCents: 700 }]);
    expect(report.rows).toHaveLength(3);
  });
  test('unreconciled old rows are classified only as headers with explicit warning', () => {
    const result = aggregateBudgetPurchases(data, [buy('2026-03-01', { totalCents: 5 })], '2026-03-01', '2026-03-01');
    expect(result).toMatchObject({ totalCents: 5, savingsCents: 0, incomplete: 1 });
    expect(result.categories).toEqual([{ id: 'unclassified', label: '', amountCents: 5 }]);
  });
  test('explicit purpose groups, coupon and unknown expenses reconcile to cash', () => {
    const purchases = [
      buy('2026-03-01', { totalCents: 520, couponCents: 30, lines: [line({ id: 'rice' }), { id: 'deposit', productId: null, amountCents: 50 }] }),
      buy('2026-03-02', { totalCents: 300, lines: [] }),
      buy('2026-03-03', { totalCents: 120, lines: [] })
    ];
    const classification = { categories: { c: 'food' }, expenses: {
      [expenseClassificationKey('2026-03-02')]: 'pets',
      [expenseClassificationKey('2026-03-01', 'deposit')]: 'household'
    } };
    const report = aggregateBudgetPurchases(data, purchases, '2026-03-01', '2026-03-31', classification);
    expect(report.foodTotalCents).toBe(500);
    expect(report.unclassifiedCents).toBe(120);
    expect(report.unallocatedCouponCents).toBe(-30);
    expect(report.groups.reduce((sum, group) => sum + group.amountCents, 0)).toBe(report.totalCents);
    expect(report.detailRows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(report.totalCents);
    expect(report.products.reduce((sum, row) => sum + row.amountCents, 0)).toBe(report.totalCents);
    expect(report.detailRows.find(row => row.lineId === 'deposit')).toMatchObject({ group: 'household', canClassifyExpense: true });
    expect(report.detailRows.find(row => row.lineId === 'rice')).toMatchObject({ group: 'food', canClassifyExpense: false });
    expect(spendingProjection(report, '2026-03', '2026-03-10')).toBe(2914);
    expect(spendingProjection(report, '2026-03', '2026-03-05')).toBeNull();
    expect(spendingProjection(report, '2026-03', '2026-04-10')).toBeNull();
  });
  test('accurate monthly bounds, empty, zero budget, over budget, negative refund', () => {
    expect(budgetMonthRange('2024-02')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    expect(budgetMonthRange('2026-12').to).toBe('2026-12-31');
    expect(validRange('2026-02-30', '2026-03-01')).toBe(false);
    expect(aggregateBudgetPurchases(data, [], '2026-01-01', '2026-01-31').totalCents).toBe(0);
    expect(budgetProgress(0, 1000)).toEqual({ remainingCents: 1000, over: false, fraction: 0 });
    expect(budgetProgress(1250, 1000)).toEqual({ remainingCents: -250, over: true, fraction: 1.25 });
    expect(budgetProgress(10, 0)).toEqual({ remainingCents: -10, over: true, fraction: 1 });
    expect(budgetProgress(-10, 100)).toEqual({ remainingCents: 110, over: false, fraction: 0 });
    expect(budgetProgress(0, null)).toBeNull();
    expect(parseBudgetCents('42,70')).toBe(4270);
    expect(parseBudgetCents('0')).toBe(0);
    expect(parseBudgetCents('')).toBeNull();
    expect(() => parseBudgetCents('1,111')).toThrow();
  });
});

describe('historical estimates', () => {
  const index = recordedPriceIndex(priceHistory);
  test('uses the latest eligible day, quantity-weighted and not future prices; stale and mismatched units unavailable', () => {
    expect(estimatedLine(index, { productId: 'p', quantity: 100, unit: 'g' }, '2026-03-31')).toMatchObject({ amountCents: 60, date: '2026-03-02' });
    expect(estimatedLine(index, { productId: 'p', quantity: 100, unit: 'ml' }, '2026-03-31').status).toBe('missing');
    expect(estimatedLine(index, { productId: 'p', quantity: 100, unit: 'g' }, '2026-02-28').status).toBe('missing');
    expect(estimatedLine(index, { productId: 'p', quantity: 100, unit: 'g' }, '2026-09-01')).toMatchObject({ status: 'stale', amountCents: null });
  });
  test('recipe uses structured quantity conversion, serving scaling and comparable meal only on complete estimate', () => {
    const meal = { recipeServings: 4, recipeIngredients: [{ name: 'Rice', productId: 'p', qty: '1/2', unit: 'kg' }] };
    const cost = recipeEstimate(meal, data, index, '2026-03-31', 8);
    expect(cost).toMatchObject({ amountCents: 600, perServingCents: 75, complete: true, servings: 8 });
    expect(hypotheticalAvoidedCost(cost, 500)).toBe(3400);
    const partial = recipeEstimate({ ...meal, recipeIngredients: [...meal.recipeIngredients, { name: 'unknown', qty: 'to taste' }] }, data, index, '2026-03-31', 8);
    expect(partial).toMatchObject({ amountCents: 600, perServingCents: null, complete: false, priced: 1, count: 2 });
    expect(hypotheticalAvoidedCost(partial, 500)).toBeNull();
  });
  test('opened stock unknown is a visibly partial subtotal; waste uses the historical date and is separate', () => {
    const stock = { productId: 'p', closed: 1, opened: 1, openedRemaining: null };
    expect(inventoryEstimate({ ...data, stock: [stock] }, index, '2026-03-31')).toMatchObject({ amountCents: 300, partial: 1, complete: false });
    expect(inventoryEstimate({ ...data, stock: [{ ...stock, openedRemaining: 125 }] }, index, '2026-03-31')).toMatchObject({ amountCents: 375, complete: true });
    const waste = wasteEstimate([{ date: '2026-03-02', productId: 'p', quantity: 100, unit: 'g' },
      { date: '2026-04-01', productId: 'p', quantity: 200, unit: 'g' }], index, '2026-03-01', '2026-03-31');
    expect(waste).toMatchObject({ amountCents: 60, priced: 1, count: 1 });
  });
  test('basket compares fixed physical quantities only when both sides have complete prices', () => {
    const basket = [{ productId: 'p', quantity: 500, unit: 'g' }];
    const a = basketEstimate(basket, index, '2026-03-31');
    const b = basketEstimate(basket, index, '2026-04-30');
    expect(basketComparison(b, a)).toBe(100);
    expect(basketComparison(a, basketEstimate(basket, index, '2026-02-01'))).toBeNull();
  });
  test('CSV quotes fields, formula operators, leading whitespace and control characters', () => {
    for (const payload of ['=1+1', '  +A1', '\t@SUM(1)', '\r-1', '-cmd']) expect(csvCell(payload)).toContain("'");
    expect(csvCell('a;"b"')).toBe('"a;""b"""');
    expect(budgetCsv([['=x', 100]])).toBe('\uFEFF"\'=x";"100"\r\n');
  });
});
