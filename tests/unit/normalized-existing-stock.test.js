import { describe, expect, it } from 'vitest';
import { additionalPantryLocations, isExistingStockPayload } from '../../src/domain/normalizedExistingStock.js';

const productId = 'product-5c0d317a-bef2-4c7b-80f7-2e6efb959229';
const first = 'loc-b5c7a598-6fe5-88ec-8f08-b3f004c578be';
const second = 'loc-427dc435-24ee-8a6c-af78-79ebf3fa0653';
const payload = { productId, locationId: second, stockUnit: 'bags', packSize: 400, packUnit: 'g',
  closed: 2, opened: 1, openedRemaining: 150, remainingEstimated: true, min: 0, expiry: '' };

describe('placing an existing normalized product', () => {
  it('accepts a known package or an unknown package without an estimated remainder', () => {
    expect(isExistingStockPayload(payload)).toBe(true);
    expect(isExistingStockPayload({ ...payload, packSize: null, packUnit: null,
      openedRemaining: null, remainingEstimated: false })).toBe(true);
  });

  it.each([
    { name: 'Must not rename' }, { productId: 'legacy-id' }, { locationId: 'stock-freezer' },
    { closed: 0, opened: 0, openedRemaining: null, remainingEstimated: false },
    { openedRemaining: 401 }, { opened: 0 }, { closed: '2' }, { expiry: 'tomorrow' }
  ])('rejects invalid or catalog-changing data: %o', changes => {
    expect(isExistingStockPayload({ ...payload, ...changes })).toBe(false);
  });

  it('shows only unoccupied, non-freezer pantry locations for the selected product', () => {
    const places = [{ id: first, name: 'Pantry' }, { id: second, name: 'Cellar' },
      { id: 'fr', name: 'Freezer', canonicalName: 'Gefrierschrank' }];
    const stock = [{ productId, locationId: first }, { productId: 'other', locationId: second }];
    expect(additionalPantryLocations(places, stock, productId)).toEqual([places[1]]);
  });
});
