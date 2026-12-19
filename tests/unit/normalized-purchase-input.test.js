import { describe, expect, it } from 'vitest';
import { prepareNormalizedPurchase } from '../../src/domain/receipts/normalizedPurchaseInput.js';

const data = {
  retailers: [{ id: 'retailer-1', name: 'Rewe', aliases: ['REWE Markt'] }],
  products: [{ id: 'product-1', defaultLocationId: 'loc-1', packSize: 500, packUnit: 'g' }],
  locations: [{ id: 'loc-1' }, { id: 'loc-2' }]
};
const draft = () => ({
  id: 'purchase-1', date: '2026-12-19', store: ' REWE Markt ', totalCents: 300,
  lines: [{ id: 'line-1', description: 'Rice', productId: 'product-1', packageCount: 2, amountCents: 300 }]
});

describe('prepareNormalizedPurchase', () => {
  it('resolves known retailer and product defaults without mutating input', () => {
    const input = draft();
    const before = structuredClone(input);
    const result = prepareNormalizedPurchase(input, data);
    expect(result.retailerId).toBe('retailer-1');
    expect(result.lines[0]).toMatchObject({ locationId: 'loc-1', packSize: 500, packUnit: 'g', packageCount: 2 });
    expect(input).toEqual(before);
  });
  it('allows an explicit location without changing the product default', () => {
    const input = draft();
    input.lines[0].locationId = 'loc-2';
    expect(prepareNormalizedPurchase(input, data).lines[0].locationId).toBe('loc-2');
    expect(data.products[0].defaultLocationId).toBe('loc-1');
  });
  it('requires missing package metadata', () => {
    const unknown = { ...data, products: [{ ...data.products[0], packSize: null, packUnit: null }] };
    expect(() => prepareNormalizedPurchase(draft(), unknown)).toThrow();
    const input = draft();
    Object.assign(input.lines[0], { packSize: 400, packUnit: 'g' });
    expect(prepareNormalizedPurchase(input, unknown).lines[0].packSize).toBe(400);
  });
  it('rejects unknown locations and products', () => {
    const input = draft();
    input.lines[0].locationId = 'missing';
    expect(() => prepareNormalizedPurchase(input, data)).toThrow();
    input.lines[0].productId = 'missing';
    expect(() => prepareNormalizedPurchase(input, data)).toThrow();
  });
  it('requires explicit creation of an unknown retailer', () => {
    const input = { ...draft(), store: 'Lidl' };
    expect(() => prepareNormalizedPurchase(input, data)).toThrow();
    expect(prepareNormalizedPurchase({ ...input, retailerId: 'retailer-2', createRetailer: true }, data)).toMatchObject({ retailerId: 'retailer-2', createRetailer: true });
  });
  it('accepts expense-only lines and generic retailer', () => {
    const input = { ...draft(), store: 'Andere', lines: [{ id: 'line-1', description: 'Lunch', amountCents: 300 }] };
    expect(prepareNormalizedPurchase(input, data)).toMatchObject({ retailerId: null, lines: [{ productId: null, locationId: null }] });
  });
  it('rejects an unreconciled total', () => {
    expect(() => prepareNormalizedPurchase({ ...draft(), totalCents: 301 }, data)).toThrow();
  });
  it('discards client-provided reference prices', () => {
    const input = draft();
    Object.assign(input.lines[0], { onOffer: true, referenceAmountCents: 9999 });
    expect(prepareNormalizedPurchase(input, data).lines[0]).toMatchObject({ referenceAmountCents: null, savingsCents: null });
  });
});
