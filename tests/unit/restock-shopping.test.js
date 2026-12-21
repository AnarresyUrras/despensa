import { describe, expect, test } from 'vitest';
import { hasRestockShoppingItem, getShoppingUnit } from '../../src/features/shopping/shoppingRequirements.js';
import { createInventoryWorkflow, validateRestockShoppingReceipt } from '../../src/services/inventoryWorkflows.js';

const product = { id: 'food', name: 'Fictional food', unit: 'Dosen' };
const op = '00000000-0000-4000-8000-000000000001';
const workflow = createInventoryWorkflow('household', 'add_restock_shopping_item', { stockId: product.id, revision: op }, op);
const stockRecord = { id: product.id, kind: 'stock' };
const shoppingRecord = { id: 'restock:' + op, kind: 'shopping' };
const receipt = { status: 'added', records: [stockRecord, shoppingRecord], used: [], missing: [] };

describe('PET-01 restock shopping', () => {
  test('recognizes open linked, checked linked and matching manual requests', () => {
    expect(hasRestockShoppingItem([{ stockId: product.id, done: false, checked: true }], product)).toBe(true);
    expect(hasRestockShoppingItem([{ name: ' fictional FOOD ', done: false }], product)).toBe(true);
    expect(hasRestockShoppingItem([{ name: product.name, unit: 'kg', done: false }], product)).toBe(false);
    expect(hasRestockShoppingItem([{ stockId: 'other', name: product.name, done: false }], product)).toBe(false);
  });
  test('matches normalized identity and canonical units without conflating different products', () => {
    const normalized = { ...product, productId: 'product-1', stockUnit: 'cans' };
    expect(hasRestockShoppingItem([{ name: product.name, unit: 'cans', done: false }], normalized)).toBe(true);
    expect(hasRestockShoppingItem([{ name: 'Former label', productId: 'product-1', unit: 'Dosen' }], normalized)).toBe(true);
    expect(hasRestockShoppingItem([{ name: product.name, productId: 'product-2', unit: 'cans' }], normalized)).toBe(false);
    expect(hasRestockShoppingItem([{ name: product.name, stockId: 'other-placement', productId: 'product-1' }], normalized)).toBe(false);
  });
  test('does not count purchased or completed entries', () => {
    expect(hasRestockShoppingItem([{ stockId: product.id, done: true }], product)).toBe(false);
  });
  test('keeps the original purchase unit when the stock unit changes', () => {
    expect(getShoppingUnit({ stock: [{ ...product, unit: 'kg' }] }, { id: 'restock:1', stockId: product.id, unit: 'Dosen' })).toBe('Dosen');
  });
  test('accepts a matching receipt, an existing requirement and a restored dismissal', () => {
    expect(() => validateRestockShoppingReceipt(workflow, receipt)).not.toThrow();
    expect(() => validateRestockShoppingReceipt(workflow, { ...receipt, status: 'existing', records: [stockRecord] })).not.toThrow();
    expect(() => validateRestockShoppingReceipt(workflow, { ...receipt, status: 'restored', records: [stockRecord, { kind: 'shopping', id: 'dismiss:auto:food' }] })).not.toThrow();
  });
  test('rejects wrong or missing shopping receipts and unrelated inventory changes', () => {
    for (const records of [[stockRecord], [stockRecord, { ...shoppingRecord, id: 'unrelated' }], [...receipt.records, { id: 'other', kind: 'stock' }]]) {
      expect(() => validateRestockShoppingReceipt(workflow, { ...receipt, records })).toThrow();
    }
  });
});
