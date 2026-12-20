import { expect, test } from 'vitest';
import { isNormalizedStockEdit, observeNormalizedStock } from '../../src/domain/normalizedStockEdit.js';
import { normalizedStockEditForm } from '../../src/features/inventory/normalizedStockEditForm.js';

const stock = { id: 'stock-a', productId: 'product-a', locationId: 'location-a', closed: 3, opened: 2,
  openedRemaining: 150, remainingEstimated: true, min: 1 };
const data = { products: [{ id: 'product-a', name: 'Erbsen', packSize: 400, packUnit: 'g', stockUnit: 'bags' }] };
const form = { name: 'Erbsen TK', closed: '3', opened: '2', remainingPercent: '18.75', min: '1', expiry: '', notes: '' };

test('form pins observed identities and retains an unchanged opened estimate', () => {
  const expected = observeNormalizedStock(data, stock);
  const event = normalizedStockEditForm('stock-a', expected, form);
  expect(event.changes).toMatchObject({ name: 'Erbsen TK', openedRemaining: 150, remainingEstimated: true });
  expect(event.expected).toMatchObject({ productId: 'product-a', locationId: 'location-a', freezerBoxId: null });
  expect(isNormalizedStockEdit({ ...event, changes: { ...event.changes, locationId: 'different' } })).toBe(false);
  expect(normalizedStockEditForm('stock-a', expected, { ...form, opened: '1' }).changes.openedRemaining).toBeNull();
  expect(() => normalizedStockEditForm('stock-a', expected, { ...form, opened: '1.5' })).toThrow();
});

test('quick consumption requires one observed open package and carries no arbitrary changes', () => {
  const expected = observeNormalizedStock(data, stock);
  const request = { stockId: 'stock-a', mode: 'consumeOpened', expected, changes: null };
  expect(isNormalizedStockEdit(request)).toBe(true);
  expect(isNormalizedStockEdit({ ...request, expected: { ...expected, opened: 0 } })).toBe(false);
  expect(isNormalizedStockEdit({ ...request, changes: { closed: 0 } })).toBe(false);
});
